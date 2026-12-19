// ── Chat UI ─────────────────────────────────────────────────

import { render } from "preact";
import { type Rendered, renderInto } from "./components/ui/render";
import { formatCompact } from "./format";
import { parseErrorMessage } from "./helpers";
import { t } from "./i18n";
import { addError, appendNode, hideThinking } from "./pages/chat/transcript/actions";
import { type MessageRole, messageBody, newMessagesButton } from "./pages/chat/transcript/loose-nodes";
import type { ThreadErrorFields } from "./pages/chat/transcript/model";
import { removeItem } from "./pages/chat/transcript/store";
import * as S from "./state";

export interface DocumentAttachment {
	display_name: string;
	stored_filename: string;
	mime_type: string;
	size_bytes?: number;
	url?: string;
}

export function clearChatEmptyState(): void {
	removeItem("dom-welcomeCard");
	removeItem("dom-noProvidersCard");
	S.chatMsgBox?.classList.remove("chat-messages-empty");
}

/** The welcome card reads from its top, also where it is taller than the screen. */
export function showsWelcome(): boolean {
	return S.chatMsgBox?.classList.contains("chat-messages-empty") === true;
}

// Scroll state for rAF-based auto-scroll — prevents re-entrancy during streaming
let isAutoScrolling = false;
/** Goes up to drop the scrolls to the bottom that wait for their frame. */
let droppedScrolls = 0;

// Scroll chat to bottom using requestAnimationFrame to sync with browser paint cycle.
// When force=false (default), checks isChatAtBottom() BEFORE scheduling to respect
// user scroll intent. Pass force=true for imperative scrolls (indicator click,
// autoScrollMode "always", user-sent messages).
export function scrollChatToBottom(force = false): void {
	if (!S.chatMsgBox || showsWelcome()) return;
	if (!force && (isAutoScrolling || !isChatAtBottom())) return;

	isAutoScrolling = true;
	const droppedBefore = droppedScrolls;

	requestAnimationFrame(() => {
		if (droppedBefore !== droppedScrolls) return;
		// The thread may have been emptied since.
		if (S.chatMsgBox && !showsWelcome()) {
			S.chatMsgBox.scrollTop = S.chatMsgBox.scrollHeight;
			hideNewContentIndicator();
		}
		isAutoScrolling = false;
	});
}

/** The reader goes somewhere else than the bottom. */
export function dropScrollsToBottom(): void {
	droppedScrolls += 1;
	isAutoScrolling = false;
}

/** Returns true when the chat scroll position is within `threshold` px of the bottom. */
export function isChatAtBottom(threshold = 60): boolean {
	if (!S.chatMsgBox) return true;
	const { scrollTop, scrollHeight, clientHeight } = S.chatMsgBox;
	return scrollHeight - scrollTop - clientHeight < threshold;
}

/**
 * Scroll to bottom only if the user is already near the bottom (smart auto-scroll).
 *
 * Dispatch pattern:
 * - autoScrollMode === "always" → force scroll (bypasses isChatAtBottom guard)
 * - isChatAtBottom() === true → user at bottom, scroll with new content
 * - else → show indicator, let user choose when to scroll
 */
export function smartScrollToBottom(): void {
	if (S.autoScrollMode === "always") {
		scrollChatToBottom(true);
		return;
	}
	if (isChatAtBottom()) {
		scrollChatToBottom();
	} else {
		showNewContentIndicator();
	}
}

let newContent: Rendered | null = null;

/** Show the "new content" floating indicator on the chat area. */
export function showNewContentIndicator(): void {
	if (!S.chatMsgBox || S.chatMsgBox.contains(newContent?.element ?? null)) return;
	hideNewContentIndicator();
	newContent = renderInto(
		S.chatMsgBox,
		newMessagesButton(() => scrollChatToBottom(true)),
	);
}

/** Hide the "new content" floating indicator. */
export function hideNewContentIndicator(): void {
	newContent?.remove();
	newContent = null;
}

/** Append a message; `markdown` renders `content` as markdown components. */
export function chatAddMsg(cls: MessageRole, content: string, markdown?: boolean): HTMLDivElement | null {
	if (!S.chatMsgBox) return null;
	const el = document.createElement("div");
	el.className = cls === "busy" ? "thread-loading" : `msg ${cls}`;
	render(messageBody(cls, content, markdown === true), el);
	if (cls === "system") el.classList.add("system-notice");
	if (cls === "system" || cls === "busy") el.dataset.testid = "thread-notice";
	appendNode(el);
	if (!S.chatBatchLoading && cls === "user") scrollChatToBottom(true);
	return el;
}

export function stripChannelPrefix(text: string): string {
	return text.replace(/^\[Telegram(?:\s+from\s+[^\]]+)?\]\s*/, "");
}

export interface ChannelFooterInfo {
	channel_type?: string;
	username?: string;
	sender_name?: string;
	message_kind?: string;
}

export function removeThinking(): void {
	hideThinking();
}

/** An error with a title: what a failed run said. */
export function chatAddErrorCard(error: ThreadErrorFields): void {
	if (!S.chatMsgBox) return;
	addError(error);
}

export function chatAddErrorMsg(message: string): void {
	chatAddErrorCard(parseErrorMessage(message));
}

/**
 * Marks `query` in the messages for a few seconds, and returns the one to show:
 * the message of history index `messageIndex`, or the first that says it.
 */
export function highlightSearch(
	msgEls: (HTMLElement | null)[],
	messageIndex: number,
	query: string,
): HTMLElement | null {
	let target = msgEls.find((el) => el?.dataset.historyIndex === String(messageIndex)) ?? null;
	const lowerQ = query.toLowerCase();
	if (!target || (target.textContent || "").toLowerCase().indexOf(lowerQ) === -1) {
		for (const candidate of msgEls) {
			if (candidate && (candidate.textContent || "").toLowerCase().indexOf(lowerQ) !== -1) {
				target = candidate;
				break;
			}
		}
	}
	if (!target) return null;
	msgEls.forEach((el) => {
		if (el) highlightTermInElement(el, query);
	});
	target.classList.add("search-highlight-msg");
	setTimeout(() => {
		if (!S.chatMsgBox) return;
		S.chatMsgBox.querySelectorAll("mark.search-term-highlight").forEach((m) => {
			const parent = m.parentNode!;
			parent.replaceChild(document.createTextNode(m.textContent || ""), m);
			parent.normalize();
		});
		S.chatMsgBox.querySelectorAll(".search-highlight-msg").forEach((el) => {
			el.classList.remove("search-highlight-msg");
		});
	}, 5000);
	return target;
}

export function highlightTermInElement(el: HTMLElement, query: string): void {
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	const lowerQ = query.toLowerCase();
	nodes.forEach((textNode) => {
		const text = textNode.nodeValue || "";
		const lowerText = text.toLowerCase();
		let idx = lowerText.indexOf(lowerQ);
		if (idx === -1) return;
		const frag = document.createDocumentFragment();
		let pos = 0;
		while (idx !== -1) {
			if (idx > pos) frag.appendChild(document.createTextNode(text.substring(pos, idx)));
			const mark = document.createElement("mark");
			mark.className = "search-term-highlight";
			mark.textContent = text.substring(idx, idx + query.length);
			frag.appendChild(mark);
			pos = idx + query.length;
			idx = lowerText.indexOf(lowerQ, pos);
		}
		if (pos < text.length) frag.appendChild(document.createTextNode(text.substring(pos)));
		textNode.parentNode?.replaceChild(frag, textNode);
	});
}

export function updateCommandInputUI(): void {
	if (!S.chatInput) return;
	const row = S.chatInput.closest(".chat-input-row");
	if (row) {
		row.classList.toggle("command-mode", S.commandModeEnabled);
	}
	const prompt = S.$("chatCommandPrompt");
	if (prompt) {
		prompt.textContent = S.sessionExecPromptSymbol || "$";
		prompt.classList.toggle("chat-command-prompt-hidden", !S.commandModeEnabled);
		prompt.setAttribute("aria-hidden", S.commandModeEnabled ? "false" : "true");
	}
	if (S.commandModeEnabled) {
		(S.chatInput as HTMLTextAreaElement).placeholder = t("chat:commandPlaceholder");
		S.chatInput.setAttribute("aria-label", t("chat:ui.commandInput"));
	} else {
		const narrow = window.matchMedia("(max-width: 767px)").matches;
		(S.chatInput as HTMLTextAreaElement).placeholder = t(narrow ? "chat:placeholderShort" : "chat:placeholder");
		S.chatInput.setAttribute("aria-label", t("chat:ui.chatInput"));
	}
	updateTokenBar();
}

export function setComposerStopButton(active: boolean, sessionKey: string = S.activeSessionKey): void {
	const btn = S.$<HTMLButtonElement>("sendBtn");
	if (!btn) return;
	const icon = btn.querySelector(".icon");
	btn.classList.toggle("is-stop", active);
	btn.classList.remove("is-stopping");
	btn.dataset.mode = active ? "stop" : "send";
	btn.dataset.stopSessionKey = active ? sessionKey : "";
	const label = active ? t("chat:ui.stop") : t("common:actions.send");
	btn.title = label;
	btn.setAttribute("aria-label", label);
	btn.disabled = active ? false : !S.connected;
	if (icon) {
		icon.classList.toggle("icon-arrow-up", !active);
		icon.classList.toggle("icon-stop", active);
	}
}

const METER_WARN_PCT = 80;
const METER_FULL_PCT = 95;

function meterNote(text: string): HTMLElement {
	const note = document.createElement("span");
	note.className = "token-bar-note";
	note.textContent = text;
	return note;
}

export function updateTokenBar(): void {
	const bar = S.$("tokenBar");
	if (!bar) return;
	const total =
		S.sessionCurrentContextTokens || S.sessionCurrentInputTokens || S.sessionTokens.input + S.sessionTokens.output;
	const knownWindow = S.sessionContextWindowKnown && S.sessionContextWindow > 0;
	const pct = knownWindow ? Math.min(100, Math.max(0, Math.round((total / S.sessionContextWindow) * 100))) : 0;
	const parts: HTMLElement[] = [];
	// Nothing used yet in a session with a known or default window: no meter.
	if (total > 0 || S.sessionContextWindow <= 0) {
		const ring = document.createElement("span");
		ring.className = "an-meter__ring";
		ring.style.setProperty("--p", String(pct));
		const count = document.createElement("span");
		count.className = "token-bar-count";
		count.textContent = S.sessionContextWindowKnown ? formatCompact(total) : `${formatCompact(total)} (?)`;
		parts.push(ring, count);
	}
	bar.classList.toggle("an-meter--warn", pct >= METER_WARN_PCT && pct < METER_FULL_PCT);
	bar.classList.toggle("an-meter--full", pct >= METER_FULL_PCT);
	bar.title =
		total > 0
			? knownWindow
				? t("chat:contextMeter.title", { used: formatCompact(total), window: formatCompact(S.sessionContextWindow) })
				: t("chat:contextMeter.titleUnknown", { used: formatCompact(total) })
			: "";
	if (!S.sessionToolsEnabled) parts.push(meterNote(t("chat:contextMeter.toolsDisabled")));
	if (S.commandModeEnabled) parts.push(meterNote(t("chat:contextMeter.shellMode")));
	bar.replaceChildren(...parts);
}
