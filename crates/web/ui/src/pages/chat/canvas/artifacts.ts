// ── Artifacts of the session and project ────────────────────
//
// Designs come from the server (`canvas.artifacts`, which also returns
// versions and exports). HTML/SVG snippets and MCP App views live in the
// transcript, so they are read from the messages on screen.

import { computed, signal } from "@preact/signals";
import { onEvent } from "../../../events";
import { activeSession, activeSessionKey } from "../../../stores/session-store";
import type { ToolItem, TranscriptItem } from "../transcript/model";
import { transcriptItems } from "../transcript/store";
import { mcpAppUri, mcpToolParts } from "../transcript/tools/apps";
import * as api from "./api";
import { snippetKey, snippetsOf, snippetTitle } from "./snippets";
import type { FrameSubject } from "./store";
import type { DesignArtifacts } from "./types";

export type ArtifactScope = "session" | "project";

export const artifactScope = signal<ArtifactScope>("session");
/** Designs created or edited in the active session; drives inline cards too. */
export const sessionArtifacts = signal<DesignArtifacts[]>([]);
export const projectArtifacts = signal<DesignArtifacts[]>([]);
export const artifactsError = signal<string | null>(null);
/** Until the server has answered, an empty list means nothing. */
export const artifactsLoading = signal<boolean>(false);

/** Project of the active session, or "" when it has none. */
export const activeProjectId = computed<string>(() => activeSession.value?.projectId || "");

export interface TranscriptArtifact {
	/** Unique within the session: `<item id>:<n>`. */
	key: string;
	/** Transcript item it came from (`data-item-id`). */
	itemId: string;
	subject: FrameSubject;
}

const RELOAD_DELAY_MS = 150;

function snippetArtifacts(item: TranscriptItem, sessionKey: string, firstNumber: number): TranscriptArtifact[] {
	if (item.kind !== "assistant" || !item.text) return [];
	return snippetsOf(item.text).map((snippet, index) => {
		const key = `${item.id}:${index}`;
		return {
			key,
			itemId: item.id,
			subject: {
				kind: "snippet",
				key: snippetKey(snippet),
				sessionKey,
				lang: snippet.lang,
				code: snippet.code,
				title: snippetTitle(snippet) || `${snippet.lang === "svg" ? "SVG" : "HTML"} #${firstNumber + index}`,
			},
		};
	});
}

function appArtifact(item: ToolItem, sessionKey: string): TranscriptArtifact | null {
	if (item.status !== "ok") return null;
	const uri = mcpAppUri(item);
	const parts = mcpToolParts(item.name);
	if (!(uri && parts)) return null;
	return {
		key: item.id,
		itemId: item.id,
		subject: { kind: "app", key: item.id, sessionKey, item, uri, title: parts.tool },
	};
}

/** Snippets and app views of the transcript on screen, oldest first. */
export const transcriptArtifacts = computed<TranscriptArtifact[]>(() => {
	const sessionKey = activeSessionKey.value;
	const found: TranscriptArtifact[] = [];
	let snippetCount = 0;
	for (const item of transcriptItems.value) {
		if (item.kind === "tool") {
			const app = appArtifact(item, sessionKey);
			if (app) found.push(app);
			continue;
		}
		const snippets = snippetArtifacts(item, sessionKey, snippetCount + 1);
		snippetCount += snippets.length;
		found.push(...snippets);
	}
	return found;
});

let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let loadToken = 0;

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Reload the session's designs, and the project's when that scope is shown. */
export async function loadArtifacts(): Promise<void> {
	loadToken += 1;
	const token = loadToken;
	const sessionKey = activeSessionKey.value;
	const projectId = activeProjectId.value;
	if (!projectId && artifactScope.value === "project") artifactScope.value = "session";
	artifactsLoading.value = true;
	try {
		const [session, project] = await Promise.all([
			api.listArtifacts({ sessionKey }),
			artifactScope.value === "project" && projectId ? api.listArtifacts({ projectId }) : Promise.resolve(null),
		]);
		if (token !== loadToken) return;
		sessionArtifacts.value = session;
		if (project) projectArtifacts.value = project;
		artifactsError.value = null;
	} catch (error) {
		if (token === loadToken) artifactsError.value = message(error);
	} finally {
		if (token === loadToken) artifactsLoading.value = false;
	}
}

/** The name the list gives to a snippet without a title ("HTML #1"), so that its card has the same one. */
export function listedTitle(snippet: string): string | undefined {
	return transcriptArtifacts.value.find((artifact) => artifact.subject.key === snippet)?.subject.title;
}

export function setArtifactScope(scope: ArtifactScope): void {
	artifactScope.value = scope;
	void loadArtifacts();
}

function scheduleReload(): void {
	if (reloadTimer) clearTimeout(reloadTimer);
	reloadTimer = setTimeout(() => {
		reloadTimer = null;
		void loadArtifacts();
	}, RELOAD_DELAY_MS);
}

let unsubscribe: (() => void) | null = null;

/** Keep the lists current on canvas events; idempotent. */
export function initArtifactEvents(): () => void {
	if (unsubscribe) return unsubscribe;
	const offs = [
		"canvas.design.created",
		"canvas.version.created",
		"canvas.design.exported",
		"canvas.design.published",
	].map((name) => onEvent(name, scheduleReload));
	unsubscribe = () => {
		for (const off of offs) off();
		if (reloadTimer) clearTimeout(reloadTimer);
		reloadTimer = null;
		unsubscribe = null;
	};
	return unsubscribe;
}

export function resetArtifacts(): void {
	loadToken += 1;
	sessionArtifacts.value = [];
	projectArtifacts.value = [];
	artifactsError.value = null;
	artifactsLoading.value = false;
	artifactScope.value = "session";
}
