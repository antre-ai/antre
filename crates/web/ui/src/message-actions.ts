// ── Message action bar (copy, voice, retry, fork) ────────────
//
// Appended to each finalized assistant message.
// The retry button opens a popover with "Try again", "Add details",
// and "More concise" options.
// Icons use CSS mask-image classes (icon-*) backed by SVG files on disk.

import { isChatAtBottom, scrollChatToBottom } from "./chat-ui";
import * as gon from "./gon";
import { CHAT_SEND_TIMEOUT_MS, sendRpc } from "./helpers";
import { t } from "./i18n";
import { buildFeedbackButtons, feedbackStatus } from "./message-feedback";
import { renderPersistedAudio } from "./message-voice";
import { regenerateLastTurn } from "./pages/chat/rewind";
import { copyToClipboard, showToast } from "./ui";

// ── Icon helper ──────────────────────────────────────────────

function iconSpan(iconClass: string): HTMLSpanElement {
	const span = document.createElement("span");
	span.className = `icon icon-sm ${iconClass}`;
	span.setAttribute("aria-hidden", "true");
	return span;
}

// ── Popover dismiss ──────────────────────────────────────────

let activePopover: HTMLElement | null = null;
let activePopoverOpener: HTMLElement | null = null;

function dismissActivePopover(): void {
	if (activePopover) {
		activePopover.remove();
		activePopover = null;
	}
}

/** Close the retry menu; focus left in it goes back to the button that opened it. */
export function closeRetryMenu(): void {
	const opener = activePopover?.contains(document.activeElement) ? activePopoverOpener : null;
	dismissActivePopover();
	opener?.focus();
}

function onDocClick(e: MouseEvent): void {
	if (activePopover && !activePopover.contains(e.target as Node)) {
		dismissActivePopover();
	}
}

// ── Core: build the action bar ───────────────────────────────

export interface MessageActionContext {
	/** Element the action bar is appended to. */
	messageEl: HTMLElement;
	/** The whole message, for copy and voice; defaults to `messageEl`. */
	hostEl?: HTMLElement;
	sessionKey: string;
	messageIndex?: number;
	text?: string;
	runId?: string;
	hasAudio?: boolean;
	audioWarning?: string;
}

export function appendMessageActions(ctx: MessageActionContext): void {
	const { messageEl, sessionKey } = ctx;
	const hostEl = ctx.hostEl || messageEl;
	const shouldKeepBottomAnchored = isChatAtBottom();

	// Surface server-side audio warnings inline on the message.
	if (ctx.audioWarning) {
		let warningEl = messageEl.querySelector(".msg-voice-warning") as HTMLElement | null;
		if (!warningEl) {
			warningEl = document.createElement("div");
			warningEl.className = "voice-error-result msg-voice-warning";
			messageEl.appendChild(warningEl);
		}
		warningEl.textContent = ctx.audioWarning;
	}

	const bar = document.createElement("div");
	bar.className = "msg-action-bar";

	// ── Copy button ──────────────────────────────────────────
	const copyTitle = t("chat:msgActions.copyMd");
	const copyBtn = actionButton("icon-copy", copyTitle);
	copyBtn.addEventListener("click", () => {
		const text = ctx.text?.trim() ? ctx.text : extractPlainText(hostEl);
		copyToClipboard(text, "", t("chat:msgActions.copyFailed")).then((ok) => {
			if (!ok) return;
			copyBtn.replaceChildren(iconSpan("icon-checkmark"));
			copyBtn.title = t("chat:msgActions.copiedMd");
			setTimeout(() => {
				copyBtn.replaceChildren(iconSpan("icon-copy"));
				copyBtn.title = copyTitle;
			}, 1500);
		});
	});
	bar.appendChild(copyBtn);

	// ── Retry button (with popover) ──────────────────────────
	const retryBtn = actionButton("icon-retry", "Retry");
	retryBtn.addEventListener("click", (e) => {
		e.stopPropagation();
		if (activePopover && activePopover.parentElement === bar) {
			dismissActivePopover();
			return;
		}
		dismissActivePopover();
		const popover = buildRetryPopover(sessionKey);
		bar.appendChild(popover);
		activePopover = popover;
		activePopoverOpener = retryBtn;
		requestAnimationFrame(() => {
			document.addEventListener("click", onDocClick, { once: true });
		});
	});
	bar.appendChild(retryBtn);

	// ── Voice button ─────────────────────────────────────────
	if (ctx.text && !ctx.hasAudio && gon.get("tts_enabled") !== false) {
		const voiceBtn = actionButton("icon-microphone", t("chat:msgActions.voiceIt"));
		voiceBtn.addEventListener("click", async () => {
			const params: Record<string, unknown> = { key: sessionKey };
			if (ctx.runId) params.runId = ctx.runId;
			if (Number.isInteger(ctx.messageIndex) && (ctx.messageIndex as number) >= 0) {
				params.messageIndex = ctx.messageIndex;
			}
			if (!(params.runId || Number.isInteger(params.messageIndex))) {
				showToast(t("chat:msgActions.noVoice"), "error");
				return;
			}
			voiceBtn.classList.add("msg-action-btn-active");
			voiceBtn.title = t("chat:msgActions.generatingVoice");
			const result = await sendRpc("sessions.voice.generate", params);
			voiceBtn.classList.remove("msg-action-btn-active");
			const payload = result?.payload as Record<string, unknown> | undefined;
			if (result?.ok && payload?.audio) {
				renderPersistedAudio(
					hostEl,
					sessionKey,
					payload.audio as string,
					true,
					payload.ttsProvider as string | undefined,
				);
				voiceBtn.replaceChildren(iconSpan("icon-checkmark"));
				voiceBtn.title = t("chat:msgActions.voiceGenerated");
			} else {
				voiceBtn.title = t("chat:msgActions.voiceIt");
				const errorMsg = (result?.error as Record<string, unknown> | undefined)?.message as string | undefined;
				showToast(errorMsg || t("chat:msgActions.voiceFailed"), "error");
			}
		});
		bar.appendChild(voiceBtn);
	}

	// ── Feedback thumbs ──────────────────────────────────────
	// Appended asynchronously: availability depends on whether any backend is
	// collecting scores, and the action bar must not wait on that check.
	void feedbackStatus().then((status) => {
		if (!(status?.enabled && status.instrumentation_active)) return;
		if (!bar.isConnected) return;
		const buttons = buildFeedbackButtons({ sessionKey, runId: ctx.runId }, actionButton);
		if (!buttons) return;
		for (const button of buttons) bar.appendChild(button);
	});

	// ── Fork button ──────────────────────────────────────────
	const forkBtn = actionButton("icon-git-fork", t("chat:msgActions.fork"));
	forkBtn.addEventListener("click", () => {
		const forkPoint = Number.isInteger(ctx.messageIndex) ? (ctx.messageIndex as number) + 1 : undefined;
		sendRpc("sessions.fork", {
			key: sessionKey,
			...(forkPoint === undefined ? {} : { forkPoint }),
		}).then((res) => {
			if (res.ok) {
				showToast(t("chat:msgActions.forked"), "success");
			} else {
				showToast(res.error?.message || t("chat:slash.forkFailed"), "error");
			}
		});
	});
	bar.appendChild(forkBtn);

	messageEl.appendChild(bar);
	if (shouldKeepBottomAnchored) scrollChatToBottom(true);
}

// ── Button factory ───────────────────────────────────────────

function actionButton(iconClass: string, title: string): HTMLButtonElement {
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = "msg-action-btn";
	btn.title = title;
	btn.setAttribute("aria-label", title);
	btn.appendChild(iconSpan(iconClass));
	return btn;
}

// ── Retry popover ────────────────────────────────────────────

function buildRetryPopover(sessionKey: string): HTMLElement {
	const pop = document.createElement("div");
	pop.className = "msg-action-popover";

	const items: Array<{ iconClass: string; label: string; action: () => void }> = [
		{
			iconClass: "icon-retry",
			label: t("chat:msgActions.regenerate"),
			action: () => {
				regenerateLastTurn(sessionKey).catch((err: unknown) => {
					showToast(err instanceof Error ? err.message : t("chat:msgActions.regenerateFailed"), "error");
				});
			},
		},
		{
			iconClass: "icon-list-plus",
			label: t("chat:msgActions.addDetails"),
			action: () => retrySend(sessionKey, t("chat:msgActions.addDetailsPrompt")),
		},
		{
			iconClass: "icon-list-minus",
			label: t("chat:msgActions.concise"),
			action: () => retrySend(sessionKey, t("chat:msgActions.concisePrompt")),
		},
	];

	for (const item of items) {
		const row = document.createElement("button");
		row.type = "button";
		row.className = "msg-action-popover-item";
		row.appendChild(iconSpan(item.iconClass));
		const span = document.createElement("span");
		span.textContent = item.label;
		row.appendChild(span);
		row.addEventListener("click", (e) => {
			e.stopPropagation();
			dismissActivePopover();
			item.action();
		});
		pop.appendChild(row);
	}

	return pop;
}

// ── Retry action ─────────────────────────────────────────────

function retrySend(sessionKey: string, text: string): void {
	sendRpc("chat.send", { text, _session_key: sessionKey }, CHAT_SEND_TIMEOUT_MS).then((res) => {
		if (!res.ok) {
			showToast(res.error?.message || t("chat:msgActions.retryFailed"), "error");
		}
	});
}

// ── Text extraction ──────────────────────────────────────────

function extractPlainText(messageEl: HTMLElement): string {
	const clone = messageEl.cloneNode(true) as HTMLElement;
	for (const sel of [
		".msg-footer",
		".msg-model-footer",
		".msg-action-bar",
		".msg-reasoning",
		".msg-voice-player-slot",
		".msg-voice-warning",
	]) {
		for (const el of clone.querySelectorAll(sel)) {
			el.remove();
		}
	}
	return (clone.textContent || "").trim();
}
