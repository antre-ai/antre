// ── Design canvas pane state ────────────────────────────────
//
// One preview pane per chat page, a tab of the side dock. It follows the active
// session: it opens when the agent creates or changes a design of that session
// (unless the user closed it for that design), reloads on every new version,
// and keeps element contexts picked for the composer.

import { computed, effect, signal } from "@preact/signals";
import { isPhone } from "../../../components/ui/viewport";
import { onEvent } from "../../../events";
import { reasonOf } from "../../../refusal";
import { activeSessionKey } from "../../../stores/session-store";
import { closeDock, dockFullscreen, dockState, openPane } from "../panes/store";
import type { ToolItem } from "../transcript/model";
import * as api from "./api";
import { isWriting, leaveField } from "./focus";
import type {
	CommentsChangedEvent,
	Design,
	DesignComment,
	DesignCreatedEvent,
	DesignVersion,
	ElementContext,
	PickedElement,
	PreviewLink,
	VersionCreatedEvent,
	Viewport,
} from "./types";

export type PaneMode = "view" | "pick" | "comment";
export type PaneView = "preview" | "artifacts";

/** Something other than a design shown in the pane's preview tab. */
export type FrameSubject =
	| { kind: "snippet"; key: string; sessionKey: string; title: string; lang: string; code: string }
	| { kind: "app"; key: string; sessionKey: string; title: string; item: ToolItem; uri: string };

export interface FrameError {
	message: string;
	source?: string;
	line?: number;
}

export const CANVAS_PANE = "core/pane.canvas";
const MAX_FRAME_ERRORS = 20;
const MAX_ELEMENT_CONTEXTS = 8;
/** Refresh preview links this long before they expire. */
const LINK_REFRESH_MARGIN_MS = 60_000;

/** Whether it is the tab in front of a dock on screen. */
export const paneOpen = computed(() => dockState.value.visible && dockState.value.active === CANVAS_PANE);
export const designs = signal<Design[]>([]);
export const activeDesign = signal<Design | null>(null);
export const versions = signal<DesignVersion[]>([]);
/** `null` shows the live files. */
export const shownVersion = signal<number | null>(null);
export const previewLink = signal<PreviewLink | null>(null);
/** Bumped to reload the frame without a new link. */
export const reloadNonce = signal<number>(0);
export const viewport = signal<Viewport>("desktop");
export const mode = signal<PaneMode>("view");
export const comments = signal<DesignComment[]>([]);
export const pendingComment = signal<PickedElement | null>(null);
export const frameErrors = signal<FrameError[]>([]);
export const paneError = signal<string | null>(null);
export const elementContexts = signal<ElementContext[]>([]);
export const paneView = signal<PaneView>("artifacts");
/** When set, the preview tab shows this instead of `activeDesign`. */
export const frameSubject = signal<FrameSubject | null>(null);

/** Designs the user closed the pane on; agent updates do not reopen them. */
const dismissed = new Set<string>();
let linkTimer: ReturnType<typeof setTimeout> | null = null;
let loadToken = 0;
let commentsToken = 0;
/** What the last `openDesign` asked for, and in which chat, to ask again after a failure. */
let wanted: { designId: string; version: number | null; sessionKey: string } | null = null;
/** What is typed about an element, for as long as its comment is pending: the form comes and goes with the tab. */
const commentDrafts = new WeakMap<PickedElement, string>();

function report(error: unknown): void {
	paneError.value = reasonOf(error);
}

function scheduleLinkRefresh(link: PreviewLink): void {
	if (linkTimer) clearTimeout(linkTimer);
	const delay = link.expiresAt * 1000 - Date.now() - LINK_REFRESH_MARGIN_MS;
	linkTimer = setTimeout(() => void refreshLink(), Math.max(delay, 5_000));
}

async function refreshLink(): Promise<void> {
	const design = activeDesign.value;
	if (!design) return;
	const token = loadToken;
	try {
		const link = await api.previewUrl(design.id, shownVersion.value);
		if (token !== loadToken) return;
		previewLink.value = link;
		scheduleLinkRefresh(link);
	} catch (error) {
		if (token === loadToken) report(error);
	}
}

async function refreshComments(): Promise<void> {
	const design = activeDesign.value;
	if (!design) return;
	const version = shownVersion.value ?? design.currentVersion;
	// Two changes in a row ask twice, and the older answer may come last.
	commentsToken += 1;
	const token = commentsToken;
	try {
		const list = await api.listComments(design.id, version || null);
		if (token === commentsToken) comments.value = list;
	} catch (error) {
		if (token === commentsToken) report(error);
	}
}

export function commentDraft(element: PickedElement): string | undefined {
	return commentDrafts.get(element);
}

export function keepCommentDraft(element: PickedElement, text: string): void {
	commentDrafts.set(element, text);
}

function hasCommentDraft(): boolean {
	const { value: element } = pendingComment;
	return element !== null && !!commentDraft(element)?.trim();
}

/** Takes the comment form away, unless something is written in it. */
function dropEmptyComment(): void {
	if (!hasCommentDraft()) pendingComment.value = null;
}

function dropDesign(): void {
	activeDesign.value = null;
	versions.value = [];
	previewLink.value = null;
	comments.value = [];
}

/** Show `designId` in the pane (live files unless `version` is given). */
export function openDesign(designId: string, version: number | null = null): Promise<void> {
	openPane(CANVAS_PANE);
	return loadDesign(designId, version);
}

async function loadDesign(designId: string, version: number | null): Promise<void> {
	loadToken += 1;
	const token = loadToken;
	const same = activeDesign.value?.id === designId && shownVersion.value === version;
	wanted = { designId, version, sessionKey: activeSessionKey.value };
	dismissed.delete(designId);
	frameSubject.value = null;
	paneView.value = "preview";
	paneError.value = null;
	frameErrors.value = [];
	mode.value = "view";
	if (same) dropEmptyComment();
	else pendingComment.value = null;
	shownVersion.value = version;
	try {
		const details = await api.getDesign(designId);
		if (token !== loadToken) return;
		if (activeDesign.value?.id !== designId) dropDesign();
		activeDesign.value = details.design;
		versions.value = details.versions;
		if (!designs.value.some((design) => design.id === designId)) {
			designs.value = [details.design, ...designs.value];
		}
		await Promise.all([refreshLink(), refreshComments()]);
	} catch (error) {
		if (token !== loadToken) return;
		// The design shown before is not the one the error is about.
		if (activeDesign.value?.id !== designId) dropDesign();
		report(error);
	}
}

export function retryOpen(): void {
	if (wanted) void openDesign(wanted.designId, wanted.version);
}

/** Whether the pane hides the chat: full screen, or on a phone. */
export function coversChat(): boolean {
	return paneOpen.value && (dockFullscreen.value || isPhone());
}

/** The dock goes to show the chat, and not because the user is done with the design. */
let isUncovering = false;

/** Shows the chat under the pane. The next change of the design may open it again. */
export function uncoverChat(): void {
	mode.value = "view";
	dockFullscreen.value = false;
	if (!isPhone()) return;
	isUncovering = true;
	closeDock();
	isUncovering = false;
}

function dismiss(): void {
	const design = activeDesign.peek();
	if (design) dismissed.add(design.id);
	mode.value = "view";
	pendingComment.value = null;
}

/** The user closes the tab or hides the dock: the agent does not open it again for this design. */
function watchDismissal(): () => void {
	let wasShown = false;
	let shownIn = "";
	return effect(() => {
		const { visible, open } = dockState.value;
		const isShown = visible && open.includes(CANVAS_PANE);
		const sessionKey = activeSessionKey.peek();
		// Another session brings its own dock.
		if (wasShown && !isShown && shownIn === sessionKey && !isUncovering) dismiss();
		wasShown = isShown;
		shownIn = sessionKey;
	});
}

/** Show a snippet or an MCP App view in the preview tab. */
export function openFrame(subject: FrameSubject): void {
	loadToken += 1;
	frameSubject.value = subject;
	paneView.value = "preview";
	openPane(CANVAS_PANE);
	paneError.value = null;
	mode.value = "view";
	pendingComment.value = null;
}

/** Whether the preview tab has something to show. */
export function hasPreview(): boolean {
	return frameSubject.value !== null || activeDesign.value !== null;
}

export async function selectVersion(version: number | null): Promise<void> {
	shownVersion.value = version;
	pendingComment.value = null;
	await Promise.all([refreshLink(), refreshComments()]);
}

export async function revertToVersion(version: number): Promise<void> {
	const design = activeDesign.value;
	if (!design) return;
	try {
		await api.revertTo(design.id, version);
		await selectVersion(null);
	} catch (error) {
		report(error);
	}
}

export function setMode(next: PaneMode): void {
	mode.value = mode.value === next ? "view" : next;
	if (mode.value !== "comment") dropEmptyComment();
}

export function recordFrameError(error: FrameError): void {
	frameErrors.value = [...frameErrors.value, error].slice(-MAX_FRAME_ERRORS);
}

export function clearFrameErrors(): void {
	frameErrors.value = [];
}

export function addElementContext(element: PickedElement): void {
	const design = activeDesign.value;
	if (!design) return;
	const context: ElementContext = {
		id: `${design.id}:${element.mid ?? element.selector}`,
		designId: design.id,
		designTitle: design.title,
		version: shownVersion.value ?? (design.currentVersion || null),
		element,
	};
	const others = elementContexts.value.filter((existing) => existing.id !== context.id);
	elementContexts.value = [...others, context].slice(-MAX_ELEMENT_CONTEXTS);
}

export function removeElementContext(id: string): void {
	elementContexts.value = elementContexts.value.filter((context) => context.id !== id);
}

/** Take (and clear) the composer's element contexts. */
export function takeElementContexts(): ElementContext[] {
	const taken = elementContexts.value;
	elementContexts.value = [];
	return taken;
}

export async function saveComment(body: string): Promise<boolean> {
	const design = activeDesign.value;
	const element = pendingComment.value;
	if (!(design && element && body.trim())) return false;
	try {
		await api.addComment(design.id, shownVersion.value, element, body.trim());
		pendingComment.value = null;
		await refreshComments();
		return true;
	} catch (error) {
		report(error);
		return false;
	}
}

export async function removeComments(commentIds: string[]): Promise<void> {
	const design = activeDesign.value;
	if (!design) return;
	try {
		await Promise.all(commentIds.map((id) => api.deleteComment(design.id, id)));
	} catch (error) {
		report(error);
	}
	await refreshComments();
}

/** Resolve comments once they were sent to the agent. */
export async function resolveSentComments(sent: DesignComment[]): Promise<void> {
	const design = activeDesign.value;
	if (!(design && sent.length)) return;
	try {
		await api.resolveComments(
			design.id,
			sent.map((comment) => comment.id),
		);
		await refreshComments();
	} catch (error) {
		report(error);
	}
}

/** Forgets the design that the pane shows, or failed to show. */
function leaveDesign(): void {
	loadToken += 1;
	wanted = null;
	paneError.value = null;
	pendingComment.value = null;
	dropDesign();
	mode.value = "view";
	paneView.value = "artifacts";
}

/** Reload the designs of `sessionKey`; forgets a design asked for in another session. */
export async function loadSessionDesigns(sessionKey: string): Promise<void> {
	const list = await api.listDesigns(sessionKey).catch(() => null);
	if (activeSessionKey.value !== sessionKey) return;
	designs.value = list ?? [];
	if (frameSubject.value && frameSubject.value.sessionKey !== sessionKey) {
		frameSubject.value = null;
		if (!activeDesign.value) paneView.value = "artifacts";
	}
	// Not what was asked for in this chat: it may be newer than the list, or come from the list of the project.
	const asked = wanted;
	if (asked && asked.sessionKey !== sessionKey && !list?.some((design) => design.id === asked.designId)) leaveDesign();
}

function belongsToActiveSession(design: Design): boolean {
	return !design.sessionKey || design.sessionKey === activeSessionKey.value;
}

/** The user has put another pane in front of it. */
function isBehind(): boolean {
	const { visible, open } = dockState.value;
	return visible && open.includes(CANVAS_PANE) && !paneOpen.value;
}

/** The pane comes up by itself. Not on a phone, where it covers the chat, while a message is being written. */
function comeUp(): void {
	if (isPhone() && !paneOpen.value) {
		if (isWriting() || elementContexts.value.length > 0) return;
		leaveField();
	}
	openPane(CANVAS_PANE);
}

/** The agent has made or changed a design that the pane does not show. */
function followAgent(designId: string): void {
	if (hasCommentDraft()) return;
	comeUp();
	void loadDesign(designId, null);
}

function onDesignCreated(payload: DesignCreatedEvent): void {
	const design = payload.design;
	if (!(design && belongsToActiveSession(design))) return;
	designs.value = [design, ...designs.value.filter((known) => known.id !== design.id)];
	followAgent(design.id);
}

function onVersionCreated(payload: VersionCreatedEvent): void {
	const shown = activeDesign.value;
	if (shown?.id === payload.designId) {
		// The event of a version the pane already loaded (the first one, when
		// it arrives after the design was opened) must not reload the frame.
		if (payload.version.version <= shown.currentVersion) return;
		activeDesign.value = { ...shown, currentVersion: payload.version.version };
		versions.value = [payload.version, ...versions.value.filter((v) => v.version !== payload.version.version)];
		if (shownVersion.value === null) {
			reloadNonce.value += 1;
			frameErrors.value = [];
			void refreshComments();
		}
		if (!(dismissed.has(shown.id) || isBehind())) comeUp();
		return;
	}
	const known = designs.value.find((design) => design.id === payload.designId);
	if (known && !(dismissed.has(known.id) || isBehind())) followAgent(known.id);
}

function onCommentsChanged(payload: CommentsChangedEvent): void {
	if (activeDesign.value?.id === payload.designId) void refreshComments();
}

let unsubscribe: (() => void) | null = null;

/** Subscribe to canvas events; idempotent. */
export function initCanvasEvents(): () => void {
	if (unsubscribe) return unsubscribe;
	const offs = [
		watchDismissal(),
		onEvent("canvas.design.created", (payload) => onDesignCreated(payload as DesignCreatedEvent)),
		onEvent("canvas.version.created", (payload) => onVersionCreated(payload as VersionCreatedEvent)),
		onEvent("canvas.comments.changed", (payload) => onCommentsChanged(payload as CommentsChangedEvent)),
	];
	unsubscribe = () => {
		for (const off of offs) off();
		unsubscribe = null;
		if (linkTimer) clearTimeout(linkTimer);
		linkTimer = null;
	};
	return unsubscribe;
}

/** Forget everything; used when the chat page unmounts. */
export function resetCanvasPane(): void {
	commentsToken += 1;
	leaveDesign();
	frameErrors.value = [];
	shownVersion.value = null;
	frameSubject.value = null;
	if (linkTimer) clearTimeout(linkTimer);
	linkTimer = null;
}
