// ── Sessions: list, switch, status helpers ──────────────────

import { confirmAction } from "./confirm";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { sendChat } from "./pages/chat/chat-send";
import { reasonOf } from "./refusal";
import { currentPrefix, navigate, sessionPath } from "./router";
import { clearSessionHistoryCache } from "./sessions/session-history";
import { switchSession } from "./sessions/session-switch";
import * as S from "./state";
import { clearSessionHistory } from "./stores/session-history-cache";
import {
	markSessionRunStateChanged,
	noteQuotaWaitChanged,
	noteSessionCleared,
	noteSessionRunEnded,
	type SendError,
	sessionStore,
} from "./stores/session-store";
import { ChannelType, type SessionMeta } from "./types";
import type { QuotaWaitInfo } from "./types/session";

// ── Re-exports from sub-modules ──────────────────────────────

export {
	cacheOutgoingUserMessage,
	cacheSessionHistoryMessage,
	clearHistoryPaginationState,
	clearSessionHistoryCache,
} from "./sessions/session-history";
export type { SearchContext } from "./sessions/session-render";
export { hideSessionLoadIndicator, refreshWelcomeCardIfNeeded } from "./sessions/session-render";

export { clearActiveSession, switchSession } from "./sessions/session-switch";

// ── Types ────────────────────────────────────────────────────

interface SessionListPage {
	sessions: SessionMeta[];
	hasMore: boolean;
	nextCursor: number | null;
	total: number | null;
}

interface SessionListPaging {
	hasMore: boolean;
	nextCursor: number | null;
	total: number | null;
	loading: boolean;
}

// ── Module-level state ──────────────────────────────────────

const SESSION_PREVIEW_MAX_CHARS = 200;
const SESSION_LIST_PAGE_LIMIT = 40;
const SESSION_LIST_REFRESH_LIMIT_MAX = 200;
const SESSION_LIST_SCROLL_THRESHOLD = 220;
const sessionListPaging: SessionListPaging = {
	hasMore: false,
	nextCursor: null,
	total: null,
	loading: false,
};
/** What the list held when a refresh was asked for while another request was under way. */
let pendingRefreshKeys: Set<string> | null = null;
let isAskingAgain = false;
let sessionListScrollEl: HTMLElement | null = null;
let sessionListScrollRaf = 0;

function listedKeys(): Set<string> {
	return new Set(sessionStore.sessions.value.map((session) => session.key));
}

/**
 * An answer tells what the server had when it was asked: what was removed here since stays out, what
 * was added since stays in. So does the open session when it is older than the page.
 */
function reconcileWithAnswer(page: SessionListPage, keysWhenAsked: Set<string>): SessionMeta[] {
	const answered = new Set(page.sessions.map((session) => session.key));
	const now = listedKeys();
	const missing = sessionStore.sessions.value.filter(
		({ key }) =>
			!answered.has(key) && (!keysWhenAsked.has(key) || (page.hasMore && key === sessionStore.activeSessionKey.value)),
	);
	return [
		...page.sessions.filter(({ key }) => now.has(key) || !keysWhenAsked.has(key)),
		...missing.map((session) => session.toMeta()),
	];
}

/**
 * A session that changed while the page was read keeps what it has here, which an event may have brought
 * without every field: read it again. Once, for a session made anew has lower versions than the old one.
 */
function askAgainIfOutdated(page: SessionListPage): void {
	const isOutdated = page.sessions.some(
		({ key, version }) => !!version && version < (sessionStore.getByKey(key)?.version ?? 0),
	);
	isAskingAgain = isOutdated && !isAskingAgain;
	if (isAskingAgain) pendingRefreshKeys ??= listedKeys();
}

function truncateSessionPreview(text: string | null | undefined): string {
	const trimmed = (text || "").trim();
	if (!trimmed) return "";
	const chars = Array.from(trimmed);
	if (chars.length <= SESSION_PREVIEW_MAX_CHARS) return trimmed;
	return `${chars.slice(0, SESSION_PREVIEW_MAX_CHARS).join("")}\u2026`;
}

// ── Fetch & render ──────────────────────────────────────────

export function fetchSessions(): void {
	refreshSessionList(listedKeys());
}

function refreshSessionList(keysWhenAsked: Set<string>): void {
	ensureSessionListScrollBinding();
	if (sessionListPaging.loading) {
		pendingRefreshKeys = keysWhenAsked;
		return;
	}

	sessionListPaging.loading = true;
	const loadedCount = Array.isArray(S.sessions) ? S.sessions.length : 0;
	const refreshLimit = Math.max(
		SESSION_LIST_PAGE_LIMIT,
		Math.min(
			Number.isInteger(loadedCount) && loadedCount > 0 ? loadedCount : SESSION_LIST_PAGE_LIMIT,
			SESSION_LIST_REFRESH_LIMIT_MAX,
		),
	);

	void fetchSessionListPage({ limit: refreshLimit })
		.then((page) => {
			const sessions = reconcileWithAnswer(page, keysWhenAsked);
			const before = listedKeys();
			applySessionList(mergeSessionListPage(S.sessions as SessionMeta[], sessions, false));
			applySessionListPaging(page);
			// What this answer leaves out was not removed here: the refresh that waits can bring it back.
			const after = listedKeys();
			for (const key of before) if (!after.has(key)) pendingRefreshKeys?.delete(key);
			askAgainIfOutdated(page);
		})
		.catch(() => {})
		.finally(finishSessionListRequest);
}

function finishSessionListRequest(): void {
	sessionListPaging.loading = false;
	const keysWhenAsked = pendingRefreshKeys;
	pendingRefreshKeys = null;
	if (keysWhenAsked) refreshSessionList(keysWhenAsked);
	else maybeLoadMoreSessionsFromScroll();
}

function toValidCursor(value: unknown): number | null {
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 0) return null;
	return parsed;
}

function parseSessionListPayload(payload: unknown): SessionListPage {
	if (Array.isArray(payload)) {
		return {
			sessions: payload as SessionMeta[],
			hasMore: false,
			nextCursor: null,
			total: payload.length,
		};
	}

	const obj = payload as Record<string, unknown> | null;
	const list = Array.isArray(obj?.sessions) ? (obj?.sessions as SessionMeta[]) : [];
	const nextCursor = toValidCursor(obj?.nextCursor);
	const hasMore = obj?.hasMore === true && nextCursor !== null;
	const total = Number(obj?.total);
	return {
		sessions: list,
		hasMore,
		nextCursor: hasMore ? nextCursor : null,
		total: Number.isInteger(total) && total >= 0 ? total : null,
	};
}

function mergeSessionListPage(
	existingSessions: SessionMeta[],
	incomingSessions: SessionMeta[],
	append: boolean,
): SessionMeta[] {
	const existing = Array.isArray(existingSessions) ? existingSessions : [];
	const incoming = Array.isArray(incomingSessions) ? incomingSessions : [];

	const oldByKey: Record<string, SessionMeta> = {};
	for (const old of existing) {
		if (!old?.key) continue;
		oldByKey[old.key] = old;
	}

	function withLocalFlags(session: SessionMeta): SessionMeta {
		if (!session?.key) return session;
		const prev = oldByKey[session.key];
		if (!prev) return session;
		const merged = { ...session };
		if (prev._localUnread) merged._localUnread = true;
		if (prev._replying) merged._replying = true;
		return merged;
	}

	if (!append) {
		return incoming.map((session) => withLocalFlags(session));
	}

	const result = existing.slice();
	const indexByKey: Record<string, number> = {};
	for (let i = 0; i < result.length; i += 1) {
		const key = result[i]?.key;
		if (!key) continue;
		indexByKey[key] = i;
	}

	for (const session of incoming) {
		if (!session?.key) continue;
		const next = withLocalFlags(session);
		const idx = indexByKey[session.key];
		if (Number.isInteger(idx)) {
			result[idx] = { ...result[idx], ...next };
			continue;
		}
		indexByKey[session.key] = result.length;
		result.push(next);
	}

	return result;
}

function applySessionList(sessions: SessionMeta[]): void {
	// Session.update() refuses fields older than what it holds.
	sessionStore.setAll(sessions);
	// Dual-write to state.js for backward compat
	S.setSessions(sessions);
	renderSessionList();
}

function applySessionListPaging(page: SessionListPage): void {
	sessionListPaging.hasMore = page.hasMore === true && Number.isInteger(page.nextCursor);
	sessionListPaging.nextCursor = sessionListPaging.hasMore ? page.nextCursor : null;
	sessionListPaging.total = Number.isInteger(page.total) ? page.total : null;
}

async function fetchSessionListPage(options?: { cursor?: number; limit?: number }): Promise<SessionListPage> {
	const opts = options || {};
	const query = new URLSearchParams();
	if (Number.isInteger(opts.cursor) && (opts.cursor as number) >= 0) {
		query.set("cursor", String(opts.cursor));
	}
	if (Number.isInteger(opts.limit) && (opts.limit as number) > 0) {
		query.set("limit", String(opts.limit));
	}

	let url = "/api/sessions";
	const qs = query.toString();
	if (qs) url += `?${qs}`;

	const response = await fetch(url, {
		headers: { Accept: "application/json" },
	});
	let payload: unknown = null;
	try {
		payload = await response.json();
	} catch {
		payload = null;
	}
	if (!response.ok) {
		throw new Error(`Failed to fetch sessions (${response.status})`);
	}
	return parseSessionListPayload(payload);
}

function shouldLoadMoreSessions(): boolean {
	const el = S.$("sessionList");
	if (!el) return false;
	if (el.clientHeight <= 0) return false;
	if (sessionListPaging.loading) return false;
	if (!(sessionListPaging.hasMore && Number.isInteger(sessionListPaging.nextCursor))) return false;
	const distance = el.scrollHeight - (el.scrollTop + el.clientHeight);
	return distance <= SESSION_LIST_SCROLL_THRESHOLD;
}

async function loadMoreSessionsPage(): Promise<void> {
	if (!shouldLoadMoreSessions()) return;
	sessionListPaging.loading = true;
	const keysWhenAsked = listedKeys();
	try {
		const page = await fetchSessionListPage({
			cursor: sessionListPaging.nextCursor as number,
			limit: SESSION_LIST_PAGE_LIMIT,
		});
		const sessions = reconcileWithAnswer(page, keysWhenAsked);
		applySessionList(mergeSessionListPage(S.sessions as SessionMeta[], sessions, true));
		if (page.sessions.length === 0) {
			applySessionListPaging({
				hasMore: false,
				nextCursor: null,
				total: page.total,
				sessions: [],
			});
		} else {
			applySessionListPaging(page);
		}
		askAgainIfOutdated(page);
	} catch {
		// Keep existing list on transient paging errors.
	} finally {
		finishSessionListRequest();
	}
}

function maybeLoadMoreSessionsFromScroll(): void {
	if (!shouldLoadMoreSessions()) return;
	void loadMoreSessionsPage();
}

function handleSessionListScroll(): void {
	if (sessionListScrollRaf) return;
	sessionListScrollRaf = requestAnimationFrame(() => {
		sessionListScrollRaf = 0;
		maybeLoadMoreSessionsFromScroll();
	});
}

function ensureSessionListScrollBinding(): void {
	const nextEl = S.$("sessionList");
	if (sessionListScrollEl === nextEl) return;
	if (sessionListScrollEl) {
		sessionListScrollEl.removeEventListener("scroll", handleSessionListScroll);
	}
	sessionListScrollEl = nextEl;
	if (!sessionListScrollEl) return;
	sessionListScrollEl.addEventListener("scroll", handleSessionListScroll, { passive: true });
}

export function markSessionLocallyCleared(key: string): void {
	if (!key) return;
	markSessionRunStateChanged(key);
	noteSessionRunEnded(key);
	noteSessionCleared(key);
	const now = Date.now();

	const session = sessionStore.getByKey(key);
	if (session) {
		session.syncCounts(0, 0);
		session.preview = "";
		session.updatedAt = now;
		session.replying.value = false;
		session.activeRunId.value = null;
		session.lastHistoryIndex.value = -1;
		session.sendErrors.value = [];
		const localVersion = Number.isInteger(session.version) ? session.version : 0;
		session.version = localVersion + 1;
		session.dataVersion.value++;
	}

	const legacy = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (legacy) {
		legacy.messageCount = 0;
		legacy.lastSeenMessageCount = 0;
		legacy.preview = "";
		legacy.updatedAt = now;
		legacy._localUnread = false;
		legacy._replying = false;
		const legacyVersion = Number.isInteger(legacy.version) ? (legacy.version as number) : 0;
		legacy.version = legacyVersion + 1;
	}
}

// ── Session list ─────────────────────────────────────────────
// `app.tsx` mounts SessionList once, and it follows the signals.

export function renderSessionList(): void {
	ensureSessionListScrollBinding();
	maybeLoadMoreSessionsFromScroll();
}

// ── Status helpers ──────────────────────────────────────────

export function setSessionReplying(key: string, replying: boolean): void {
	markSessionRunStateChanged(key);
	if (!replying) noteSessionRunEnded(key);
	// Update store signal -- Preact SessionList re-renders automatically.
	const session = sessionStore.getByKey(key);
	if (session) {
		session.replying.value = replying;
		// A run that replies again is past its quota wait.
		if (replying) setSessionQuotaWait(key, null);
	}
	// Dual-write: update plain S.sessions object
	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry) entry._replying = replying;
}

/** Mark a session's run as parked until a provider quota resets, or clear it. */
export function setSessionQuotaWait(key: string, wait: QuotaWaitInfo | null): void {
	noteQuotaWaitChanged(key);
	const session = sessionStore.getByKey(key);
	if (session) session.quotaWait.value = wait;
}

export function addSessionSendError(key: string, error: SendError): void {
	const session = sessionStore.getByKey(key);
	if (session) session.sendErrors.value = [...session.sendErrors.value.slice(-19), error];
}

/** Forget the error `id`, or all of them. */
export function clearSessionSendErrors(key: string, id?: string): void {
	const session = sessionStore.getByKey(key);
	if (session)
		session.sendErrors.value = session.sendErrors.value.filter((error) => id !== undefined && error.id !== id);
}

export function setSessionActiveRunId(key: string, runId: string | null): void {
	markSessionRunStateChanged(key);
	const session = sessionStore.getByKey(key);
	if (session) session.activeRunId.value = runId || null;
	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry) (entry as SessionMeta & { _activeRunId?: string | null })._activeRunId = runId || null;
}

export function setSessionUnread(key: string, unread: boolean): void {
	// Update store signal -- Preact SessionList re-renders automatically.
	const session = sessionStore.getByKey(key);
	if (session) session.localUnread.value = unread;
	// Dual-write: update plain S.sessions object
	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry) entry._localUnread = unread;
}

export function bumpSessionCount(key: string, increment: number): void {
	// Update store -- bumpCount bumps dataVersion for automatic re-render.
	const session = sessionStore.getByKey(key);
	if (session) {
		session.bumpCount(increment);
	}

	// Dual-write: update the underlying S.sessions data.
	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry) {
		entry.messageCount = (entry.messageCount || 0) + increment;
		if (key === S.activeSessionKey) {
			entry.lastSeenMessageCount = entry.messageCount;
		}
	}
}

/** Set first-message preview optimistically so sidebar updates without reload. */
export function seedSessionPreviewFromUserText(key: string, text: string): void {
	const preview = truncateSessionPreview(text);
	if (!preview) return;
	const now = Date.now();

	const session = sessionStore.getByKey(key);
	if (session && !session.preview) {
		session.preview = preview;
		session.updatedAt = now;
		session.dataVersion.value++;
	}

	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry && !entry.preview) {
		entry.preview = preview;
		entry.updatedAt = now;
	}
}

export function removeSessionFromClientState(
	key: string,
	options?: { nextKey?: string; navigateIfActive?: boolean },
): boolean {
	const opts = options || {};
	if (!key) return false;
	const removedActive = sessionStore.activeSessionKey.value === key;
	const removed = sessionStore.remove(key);
	if (!removed) return false;
	const nextKey = opts.nextKey || sessionStore.activeSessionKey.value || "main";
	if (removedActive && nextKey !== sessionStore.activeSessionKey.value) sessionStore.setActive(nextKey);
	clearSessionHistoryCache(key);
	S.setSessions((S.sessions as SessionMeta[]).filter((session) => session.key !== key));
	renderSessionList();
	if (!removedActive) return true;
	S.setActiveSessionKey(nextKey);
	if (opts.navigateIfActive && location.pathname.startsWith("/chats/")) navigate(sessionPath(nextKey));
	return true;
}

// ── New session button ──────────────────────────────────────
export function startNewSession(initialMessage?: string, projectId?: string): void {
	const id = crypto.randomUUID
		? crypto.randomUUID()
		: ([1e7].toString() + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
				(Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16),
			);
	const key = `session:${id}`;
	if (currentPrefix === "/chats") {
		switchSession(key, null, projectId || undefined);
	} else {
		navigate(sessionPath(key));
	}

	const message = initialMessage?.trim();
	if (!message) return;
	const input = S.chatInput;
	if (!input) return;
	input.value = message;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	sendChat();
}

const newSessionBtn = S.$("newSessionBtn") as HTMLElement;
newSessionBtn.addEventListener("click", () => startNewSession());

export function isArchivableSession(session: SessionMeta): boolean {
	return (session as SessionMeta & { activeChannel?: boolean }).activeChannel !== true || session.archived === true;
}

/** The reply target stored in `SessionMeta.channelBinding`, JSON or already parsed. */
interface ParsedChannelBinding {
	channel_type?: string;
	account_id?: string;
	chat_id?: string;
	thread_id?: string;
}

function parseChannelBinding(session: SessionMeta): ParsedChannelBinding | null {
	const binding = session.channelBinding;
	if (!binding) return null;
	if (typeof binding !== "string") return binding as ParsedChannelBinding;
	try {
		return JSON.parse(binding) as ParsedChannelBinding;
	} catch (_error) {
		return null;
	}
}

/** Human-readable "telegram · bot1 · -100123" label for a bound session. */
export function channelBindingLabel(session: SessionMeta): string {
	const binding = parseChannelBinding(session);
	if (!binding) return "";
	return [binding.channel_type, binding.account_id, binding.chat_id].filter(Boolean).join(" · ");
}

/**
 * Whether this session's channel binding can be cleared.
 *
 * A session created by a channel is that chat's own conversation — its history
 * is the room's history, and the next inbound message would re-bind it, so the
 * server refuses to unbind it. A session that was *attached* to a chat has its
 * own key and can be released, which is what restores tools and private context
 * to it in the web UI. Mirrors `channel_binding_clear_refusal` in
 * `crates/gateway/src/session/service.rs`.
 */
export function isChannelUnbindableSession(session: SessionMeta): boolean {
	const binding = parseChannelBinding(session);
	if (!(binding?.channel_type && binding.account_id && binding.chat_id)) return false;
	const parts = [binding.channel_type, binding.account_id, binding.chat_id];
	if (binding.thread_id) parts.push(binding.thread_id);
	return session.key !== parts.join(":");
}

/** Session key schemes that name a channel, so a bulk delete keeps them. */
const CHANNEL_SCHEMES = new Set<string>(Object.values(ChannelType));

/**
 * Mirrors `is_cleared_by_clear_all` in `crates/gateway/src/session/maintenance.rs`:
 * one rule for every channel. `main`, cron jobs, and every channel session
 * (bound or named by a channel scheme) are kept; everything else is cleared.
 */
function isClearableSession({ key, channelBinding }: SessionMeta): boolean {
	if (key === "main" || key.startsWith("cron:") || channelBinding) return false;
	const colon = key.indexOf(":");
	return colon < 0 || !CHANNEL_SCHEMES.has(key.slice(0, colon));
}

interface ClearedSessions {
	deleted: number;
	/** How many the server could not delete. */
	left: number;
	/** Why nothing was. */
	refused?: string;
}

/** Null when the user does not want it. */
export async function clearAllSessions(): Promise<ClearedSessions | null> {
	// The list of the page holds the latest ones only.
	const listed = await sendRpc<SessionMeta[]>("sessions.list", {});
	if (!listed.ok) return { deleted: 0, left: 0, refused: reasonOf(listed.error) };
	const count = (listed.payload ?? []).filter(isClearableSession).length;
	if (count === 0) return { deleted: 0, left: 0 };
	const agreed = await confirmAction({
		title: t("sessions:list.bulkDeleteConfirm", { count }),
		text: t("sessions:list.bulkDeleteConfirmText"),
		confirmLabel: t("common:actions.delete"),
		tone: "danger",
	});
	if (!agreed) return null;
	const res = await sendRpc<{ deleted?: number }>("sessions.clear_all", {});
	if (!res.ok) return { deleted: 0, left: 0, refused: reasonOf(res.error) };
	clearSessionHistory();
	const active = sessionStore.getByKey(sessionStore.activeSessionKey.value);
	if (active && isClearableSession(active as unknown as SessionMeta)) switchSession("main");
	fetchSessions();
	const deleted = res.payload?.deleted ?? count;
	return { deleted, left: Math.max(0, count - deleted) };
}
