// ── Chat page ────────────────────────────────────────────────
//
// `ChatLayout` draws the page; this file opens it on a session, and holds the
// keys of the composer and of the page.

import { effect, untracked } from "@preact/signals";
import { render } from "preact";
import { hideNewContentIndicator, isChatAtBottom, setComposerStopButton, updateCommandInputUI } from "../chat-ui";
import { hasOpenLayer } from "../components/ui/layers";
import type { MenuItem } from "../components/ui/Menu";
import { sendRpc } from "../helpers";
import { locale, t } from "../i18n";
import { clearPendingAttachments } from "../media-drop";
import { fetchModels } from "../models";
import { fetchProjects } from "../projects";
import { registerPrefix, sessionPath } from "../router";
import { routes } from "../routes";
import { defaultSessionSandbox, updateSandboxImageUI, updateSandboxUI } from "../sandbox";
import { switchSession } from "../sessions";
import * as S from "../state";
import { initVoiceInput, teardownVoiceInput } from "../voice-input";
import { handleApprovalShortcut } from "./chat/ApprovalDock";
import { ChatLayout } from "./chat/ChatLayout";
import { closeContextDialogs, openDebugContext, openFullContext } from "./chat/ContextDialogs";
import { mountCanvas, unmountCanvas } from "./chat/canvas/mount";
import { chatAutoResize, handleHistoryDown, handleHistoryUp, sendChat } from "./chat/chat-send";
import { mcpToolsEnabled } from "./chat/chat-toggles";
import { bindComposerDrafts } from "./chat/composer-drafts";
import { queueModeForKey, submitComposer } from "./chat/composer-modes";
import { reportEditError } from "./chat/EditDialog";
import { closeMentions, mentionHandleInput } from "./chat/FileMentions";
import { closePromptSearch, promptSearchHandleKeydown } from "./chat/PromptSearch";
import { mountPanes, unmountPanes } from "./chat/panes/mount";
import { handleQuestionShortcut } from "./chat/questions/QuestionDock";
import { editPickerOpen, fetchRewindPoints } from "./chat/rewind";
import { slashHandleInput, slashHideMenu } from "./chat/SlashMenu";
import { keepToastsAbove } from "./chat/toast-inset";
import { mountTranscript, unmountTranscript } from "./chat/transcript/Transcript";
import { resetVoiceNote } from "./chat/VoiceNote";
import { trackVersions } from "./chat/versions";

export { renderCompactCard } from "./chat/CompactCard";
export { maybeRefreshFullContext } from "./chat/ContextDialogs";

// ── MCP toggle ───────────────────────────────────────────────
export function updateMcpToggleUI(enabled: boolean): void {
	mcpToolsEnabled.value = enabled;
}

function toggleMcp(): void {
	const nextEnabled = !mcpToolsEnabled.value;
	sendRpc("sessions.patch", { key: S.activeSessionKey, mcpDisabled: !nextEnabled }).then((res) => {
		if (res.ok) updateMcpToggleUI(nextEnabled);
	});
}

/** Page-level items appended to the session menu in the chat header. */
function chatMenuItems(): MenuItem[] {
	return [
		{
			id: "mcp",
			label: mcpToolsEnabled.value ? t("chat:menu.disableMcp") : t("chat:menu.enableMcp"),
			icon: "link",
			onSelect: toggleMcp,
		},
		{ id: "debug", label: t("chat:menu.debugContext"), icon: "wrench", onSelect: openDebugContext },
		{ id: "full-context", label: t("chat:menu.fullContext"), icon: "file", onSelect: openFullContext },
	];
}

// ── Chat copy handler ───────────────────────────────────────

function msgRole(el: Element): string | null {
	if (el.classList.contains("user")) return "You";
	if (el.classList.contains("assistant")) return "Assistant";
	return null;
}

function handleChatCopy(e: ClipboardEvent): void {
	const sel = window.getSelection();
	if (!sel || sel.isCollapsed || !S.chatMsgBox) return;
	const lines: string[] = [];
	for (const msg of S.chatMsgBox.querySelectorAll(".msg")) {
		if (!sel.containsNode(msg, true)) continue;
		const role = msgRole(msg);
		if (!role) continue;
		const text = sel.containsNode(msg, false) ? (msg.textContent || "").trim() : sel.toString().trim();
		if (text) lines.push(`${role}:\n${text}`);
	}
	if (lines.length > 1) {
		e.preventDefault();
		e.clipboardData?.setData("text/plain", lines.join("\n\n"));
	}
}

// ── Keys ──────────────────────────────────────────────────────

/** Returns what stops keeping the draft. */
function bindChatComposer(): () => void {
	const chatInput = S.chatInput as HTMLTextAreaElement;
	chatInput.addEventListener("input", () => {
		chatAutoResize();
		slashHandleInput();
		mentionHandleInput();
	});
	chatInput.addEventListener("keydown", (e: KeyboardEvent) => {
		if (promptSearchHandleKeydown(e)) return;
		if (e.key === "Escape" && S.commandModeEnabled && !chatInput.value.trim()) {
			e.preventDefault();
			S.setCommandModeEnabled(false);
			return;
		}
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			submitComposer(queueModeForKey(e));
			return;
		}
		if (e.key === "ArrowUp" && chatInput.selectionStart === 0 && !e.shiftKey) {
			e.preventDefault();
			handleHistoryUp();
			return;
		}
		if (e.key === "ArrowDown" && chatInput.selectionStart === chatInput.value.length && !e.shiftKey) {
			e.preventDefault();
			handleHistoryDown();
		}
	});
	return bindComposerDrafts(chatInput);
}

function stopGeneration(btn: HTMLButtonElement | null): void {
	const sessionKey = btn?.dataset.stopSessionKey || S.activeSessionKey;
	if (btn) {
		btn.disabled = true;
		btn.classList.add("is-stopping");
		btn.title = t("chat:page.stopping");
		btn.setAttribute("aria-label", t("chat:page.stopping"));
	}
	sendRpc("chat.abort", { sessionKey }).catch(() => setComposerStopButton(true, sessionKey));
}

function handleComposerSendClick(e: MouseEvent): void {
	const btn = e.currentTarget as HTMLButtonElement;
	if (btn.dataset.mode !== "stop") {
		sendChat();
		return;
	}
	stopGeneration(btn);
}

const DOUBLE_ESCAPE_MS = 600;
let lastIdleEscapeAt = 0;

/** Esc Esc with an empty composer and no running reply picks a message to edit. */
function handleDoubleEscape(e: KeyboardEvent): void {
	if ((S.chatInput as HTMLTextAreaElement | null)?.value.trim()) return;
	const now = Date.now();
	if (now - lastIdleEscapeAt > DOUBLE_ESCAPE_MS) {
		lastIdleEscapeAt = now;
		return;
	}
	lastIdleEscapeAt = 0;
	e.preventDefault();
	const sessionKey = S.activeSessionKey;
	fetchRewindPoints(sessionKey)
		.then((points) => {
			editPickerOpen.value = { sessionKey, points };
		})
		.catch(reportEditError);
}

let approvalShortcutHandler: ((e: KeyboardEvent) => void) | null = null;
let escapeStopHandler: ((e: KeyboardEvent) => void) | null = null;

function bindChatShortcuts(): void {
	approvalShortcutHandler = (e: KeyboardEvent) => {
		if (hasOpenLayer()) return;
		if (!handleApprovalShortcut(e)) handleQuestionShortcut(e);
	};
	escapeStopHandler = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || e.shiftKey || e.defaultPrevented || e.isComposing) return;
		if (hasOpenLayer()) return;
		const btn = S.chatSendBtn as HTMLButtonElement | null;
		if (btn?.dataset.mode === "stop" && !btn.disabled) {
			e.preventDefault();
			stopGeneration(btn);
			return;
		}
		handleDoubleEscape(e);
	};
	document.addEventListener("keydown", approvalShortcutHandler, true);
	document.addEventListener("keydown", escapeStopHandler);
}

function unbindChatShortcuts(): void {
	if (approvalShortcutHandler) document.removeEventListener("keydown", approvalShortcutHandler, true);
	if (escapeStopHandler) document.removeEventListener("keydown", escapeStopHandler);
	approvalShortcutHandler = null;
	escapeStopHandler = null;
}

// ── Session ───────────────────────────────────────────────────

function resolveInitialSessionKey(sessionKeyFromUrl: string | null): string {
	if (sessionKeyFromUrl) return sessionKeyFromUrl;
	const sk = localStorage.getItem("antre-session") || "main";
	history.replaceState(null, "", sessionPath(sk));
	return sk;
}

// The session the page was opened on, kept until the socket is up to start it.
let pageSessionKey: string | null = null;
let pageSessionStarted = false;

function startInitialChatSession(sessionKey: string): void {
	pageSessionKey = sessionKey;
	if (!S.connected) return;
	pageSessionStarted = true;
	(S.chatSendBtn as HTMLButtonElement).disabled = false;
	switchSession(sessionKey);
}

/**
 * After the WebSocket (re)connects: start the session the page was opened on,
 * or reload the active one in place, keeping the page, the composer's text and
 * the scroll position. Returns false when the chat page is not mounted.
 */
export function resumeChatSession(): boolean {
	if (!S.chatMsgBox?.isConnected) return false;
	const key = pageSessionStarted ? S.activeSessionKey || pageSessionKey : pageSessionKey;
	if (!key) return false;
	startInitialChatSession(key);
	return true;
}

// ── Page registration ────────────────────────────────────────

/** What the page is drawn in, while it is open. */
let page: HTMLElement | null = null;
/** What to undo when the page closes, last first. */
let cleanups: (() => void)[] = [];

/** The texts that `chat-ui.ts` writes by hand follow the language too. */
function keepComposerTexts(): () => void {
	return effect(() => {
		void locale.value;
		untracked(() => {
			updateCommandInputUI();
			const { mode, stopSessionKey } = S.chatSendBtn?.dataset ?? {};
			setComposerStopButton(mode === "stop", stopSessionKey || S.activeSessionKey);
		});
	});
}

function openChatPage(container: HTMLElement, sessionKeyFromUrl?: string | null): void {
	// Back and forward between two chats open the page again without closing it.
	if (page) closeChatPage();
	page = container;
	render(<ChatLayout menuItems={chatMenuItems} onSend={sendChat} onSendClick={handleComposerSendClick} />, container);
	const messages = S.$("messages")!;
	S.setChatMsgBox(messages);
	S.setChatInput(S.$("chatInput"));
	S.setChatSendBtn(S.$("sendBtn"));
	mountTranscript(messages);

	updateSandboxUI(defaultSessionSandbox(S.activeSessionKey));
	updateSandboxImageUI(null);
	updateMcpToggleUI(true);
	void fetchModels();
	fetchProjects();
	mountCanvas();
	mountPanes();
	bindChatShortcuts();
	cleanups = [keepToastsAbove(messages), keepComposerTexts(), trackVersions()];

	startInitialChatSession(resolveInitialSessionKey(sessionKeyFromUrl ?? null));
	cleanups.push(bindChatComposer());

	messages.addEventListener("copy", handleChatCopy);
	messages.addEventListener("scroll", () => isChatAtBottom() && hideNewContentIndicator(), { passive: true });
	initVoiceInput();
	S.chatInput?.focus();
}

function closeChatPage(): void {
	pageSessionKey = null;
	pageSessionStarted = false;
	for (const cleanup of cleanups.reverse()) cleanup();
	cleanups = [];
	unbindChatShortcuts();
	slashHideMenu();
	closeMentions();
	closePromptSearch();
	closeContextDialogs();
	resetVoiceNote();
	teardownVoiceInput();
	clearPendingAttachments();
	unmountCanvas();
	unmountPanes();
	unmountTranscript();
	if (page) render(null, page);
	page = null;
	S.setChatMsgBox(null);
	S.setChatInput(null);
	S.setChatSendBtn(null);
	S.setStreamEl(null);
	S.setStreamText("");
}

registerPrefix(routes.chats!, openChatPage, closeChatPage);
