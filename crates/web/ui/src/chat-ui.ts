// ── Chat UI ─────────────────────────────────────────────────

import { h, render } from "preact";
import { formatTokens, parseErrorMessage, sendRpc, updateCountdown } from "./helpers";
import { t } from "./i18n";
import { Markdown } from "./markdown/MarkdownView";
import { appendNode, hideThinking, removeNode } from "./pages/chat/transcript/actions";
import { removeItem } from "./pages/chat/transcript/store";
import * as S from "./state";

interface ErrorCardData {
	icon?: string;
	title: string;
	detail?: string;
	provider?: string;
	resetsAt?: number | null;
}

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

// Scroll state for rAF-based auto-scroll — prevents re-entrancy during streaming
let isAutoScrolling = false;

// Scroll chat to bottom using requestAnimationFrame to sync with browser paint cycle.
// When force=false (default), checks isChatAtBottom() BEFORE scheduling to respect
// user scroll intent. Pass force=true for imperative scrolls (indicator click,
// autoScrollMode "always", user-sent messages).
export function scrollChatToBottom(force = false): void {
	if (!S.chatMsgBox) return;
	if (!force && (isAutoScrolling || !isChatAtBottom())) return;

	isAutoScrolling = true;

	requestAnimationFrame(() => {
		if (S.chatMsgBox) {
			S.chatMsgBox.scrollTop = S.chatMsgBox.scrollHeight;
			hideNewContentIndicator();
		}
		isAutoScrolling = false;
	});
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

/** Show the "new content" floating indicator on the chat area. */
export function showNewContentIndicator(): void {
	if (!S.chatMsgBox) return;
	let indicator = S.chatMsgBox.querySelector(".new-content-indicator") as HTMLButtonElement | null;
	if (!indicator) {
		indicator = document.createElement("button") as HTMLButtonElement;
		indicator.className = "new-content-indicator";
		indicator.type = "button";
		indicator.textContent = `\u2193 ${t("chat:ui.newMessages")}`;
		indicator.addEventListener("click", () => {
			scrollChatToBottom(true);
		});
		S.chatMsgBox.appendChild(indicator);
	}
}

/** Hide the "new content" floating indicator. */
export function hideNewContentIndicator(): void {
	if (!S.chatMsgBox) return;
	const indicator = S.chatMsgBox.querySelector(".new-content-indicator");
	if (indicator) indicator.remove();
}

export type MessageRole = "user" | "assistant" | "system" | "error";

/** Append a message; `markdown` renders `content` as markdown components. */
export function chatAddMsg(cls: MessageRole, content: string, markdown?: boolean): HTMLDivElement | null {
	if (!S.chatMsgBox) return null;
	clearChatEmptyState();
	const el = document.createElement("div");
	el.className = `msg ${cls}`;
	if (cls === "system") {
		el.classList.add("system-notice");
	} else if (cls === "error") {
		el.setAttribute("role", "alert");
	}
	if (markdown) {
		render(h(Markdown, { text: content }), el);
	} else {
		el.textContent = content;
	}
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

export function appendChannelFooter(el: HTMLElement, channel: ChannelFooterInfo): void {
	const ft = document.createElement("div");
	ft.className = "msg-channel-footer";
	let label = channel.channel_type || "channel";
	const who = channel.username ? `@${channel.username}` : channel.sender_name;
	if (who) label += ` \u00b7 ${who}`;
	if (channel.message_kind === "voice") {
		const icon = document.createElement("span");
		icon.className = "voice-icon";
		icon.setAttribute("aria-hidden", "true");
		ft.appendChild(icon);
	}

	const text = document.createElement("span");
	text.textContent = t("chat:viaChannel", { label });
	ft.appendChild(text);
	el.appendChild(ft);
}

export function removeThinking(): void {
	hideThinking();
}

export function appendReasoningDisclosure(
	messageEl: HTMLElement | null,
	reasoningText: string | null | undefined,
): HTMLDetailsElement | null {
	if (!messageEl) return null;
	const normalized = String(reasoningText || "").trim();
	if (!normalized) return null;
	const existing = messageEl.querySelector(".msg-reasoning");
	if (existing) existing.remove();
	const details = document.createElement("details");
	details.className = "msg-reasoning";
	const summary = document.createElement("summary");
	summary.className = "msg-reasoning-summary";
	summary.textContent = t("chat:ui.reasoning");
	details.appendChild(summary);
	const body = document.createElement("div");
	body.className = "msg-reasoning-body";
	body.textContent = normalized;
	details.appendChild(body);
	messageEl.appendChild(details);
	return details;
}

// The transcript mounts a new card on the next frame, so callers decorating
// the card just added cannot find it in the DOM yet.
let lastErrorCard: HTMLElement | null = null;

export function chatAddErrorCard(err: ErrorCardData): HTMLElement | null {
	if (!S.chatMsgBox) return null;
	clearChatEmptyState();
	const el = document.createElement("div");
	el.className = "msg error-card";

	const icon = document.createElement("div");
	icon.className = "error-icon";
	icon.textContent = err.icon || "\u26A0\uFE0F";
	el.appendChild(icon);

	const body = document.createElement("div");
	body.className = "error-body";

	const title = document.createElement("div");
	title.className = "error-title";
	title.textContent = err.title;
	body.appendChild(title);

	if (err.detail) {
		const detail = document.createElement("div");
		detail.className = "error-detail";
		detail.textContent = err.detail;
		body.appendChild(detail);
	}

	if (err.provider) {
		const prov = document.createElement("div");
		prov.className = "error-detail";
		prov.textContent = t("chat:ui.provider", { provider: err.provider });
		prov.style.marginTop = "4px";
		prov.style.opacity = "0.6";
		body.appendChild(prov);
	}

	if (err.resetsAt) {
		const countdown = document.createElement("div");
		countdown.className = "error-countdown";
		el.appendChild(body);
		el.appendChild(countdown);
		updateCountdown(countdown, err.resetsAt);
		const timer = setInterval(() => {
			if (updateCountdown(countdown, err.resetsAt!)) clearInterval(timer);
		}, 1000);
	} else {
		el.appendChild(body);
	}

	appendNode(el);
	lastErrorCard = el;
	return el;
}

/** Add a Cancel button to the last error card of a run parked on a quota. */
export function addQuotaWaitCancelButton(sessionKey: string): void {
	const lastCard = lastErrorCard;
	if (!lastCard) return;
	// A run tried again and refused again replaces its earlier card.
	for (const card of S.chatMsgBox?.querySelectorAll<HTMLElement>(".error-card[data-quota-wait-session]") || []) {
		if (card !== lastCard && card.dataset.quotaWaitSession === sessionKey) removeNode(card);
	}
	lastCard.dataset.quotaWaitSession = sessionKey;
	const btn = document.createElement("button");
	btn.className = "provider-btn provider-btn-secondary quota-wait-cancel-btn";
	btn.textContent = t("errors:chat.cancelWait", "Cancel");
	btn.onclick = () => {
		btn.disabled = true;
		sendRpc("chat.cancel_quota_wait", { sessionKey });
	};
	const body = lastCard.querySelector(".error-body");
	if (body) body.appendChild(btn);
}

export function chatAddErrorMsg(message: string): HTMLElement | null {
	return chatAddErrorCard(parseErrorMessage(message));
}

export function highlightAndScroll(msgEls: (HTMLElement | null)[], messageIndex: number, query: string): void {
	let target: HTMLElement | null = null;
	if (messageIndex >= 0 && messageIndex < msgEls.length && msgEls[messageIndex]) {
		target = msgEls[messageIndex];
	}
	const lowerQ = query.toLowerCase();
	if (!target || (target.textContent || "").toLowerCase().indexOf(lowerQ) === -1) {
		for (const candidate of msgEls) {
			if (candidate && (candidate.textContent || "").toLowerCase().indexOf(lowerQ) !== -1) {
				target = candidate;
				break;
			}
		}
	}
	if (!target) return;
	msgEls.forEach((el) => {
		if (el) highlightTermInElement(el, query);
	});
	target.scrollIntoView({ behavior: "smooth", block: "center" });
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

export function chatAutoResize(): void {
	if (!S.chatInput) return;
	S.chatInput.style.height = "auto";
	S.chatInput.style.height = `${Math.min(S.chatInput.scrollHeight, 120)}px`;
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
		count.textContent = S.sessionContextWindowKnown ? formatTokens(total) : `${formatTokens(total)} (?)`;
		parts.push(ring, count);
	}
	bar.classList.toggle("an-meter--warn", pct >= METER_WARN_PCT && pct < METER_FULL_PCT);
	bar.classList.toggle("an-meter--full", pct >= METER_FULL_PCT);
	bar.title =
		total > 0
			? knownWindow
				? t("chat:contextMeter.title", { used: formatTokens(total), window: formatTokens(S.sessionContextWindow) })
				: t("chat:contextMeter.titleUnknown", { used: formatTokens(total) })
			: "";
	if (!S.sessionToolsEnabled) parts.push(meterNote(t("chat:contextMeter.toolsDisabled")));
	if (S.commandModeEnabled) parts.push(meterNote(t("chat:contextMeter.shellMode")));
	bar.replaceChildren(...parts);
}
