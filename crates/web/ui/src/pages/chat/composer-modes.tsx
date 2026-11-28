// ── Sending while a reply runs ──────────────────────────────
//
// Enter queues the message until the reply ends, Alt+Enter steers the
// running reply with it, Mod+Enter stops the reply and sends it now. With
// an empty message box the same keys act on the next queued message.

import { signal } from "@preact/signals";
import { render } from "preact";
import { t as translate, useTranslation } from "../../i18n";
import { hasPendingAttachments } from "../../media-drop";
import * as S from "../../state";
import { activeSession } from "../../stores/session-store";
import { showToast } from "../../ui";
import { sendChat } from "./chat-send";
import { applyQueueMode, nextActionableQueued, type QueueMode } from "./queue";
import { isMac, shortcutText } from "./shortcut-keys";

/** Whether the message box holds text; kept in step by `syncComposerHasText`. */
export const composerHasText = signal(false);

export function syncComposerHasText(): void {
	composerHasText.value = !!(S.chatInput as HTMLTextAreaElement | null)?.value.trim();
}

function replying(): boolean {
	return activeSession.value?.replying.value === true;
}

/** The queue mode an Enter key press asks for. */
export function queueModeForKey(e: KeyboardEvent): QueueMode {
	const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
	if (mod && !e.altKey) return "now";
	if (e.altKey && !e.metaKey && !e.ctrlKey) return "steer";
	return "wait";
}

/** Send the message box, or act on the next queued message when it is empty. */
export function submitComposer(mode: QueueMode): void {
	const empty = !((S.chatInput as HTMLTextAreaElement | null)?.value.trim() || hasPendingAttachments());
	if (!(empty && mode !== "wait" && replying())) {
		sendChat(mode);
		return;
	}
	const entry = nextActionableQueued(S.activeSessionKey);
	if (!entry) return;
	void applyQueueMode(entry, mode).then((ok) => {
		if (!ok) showToast(translate(mode === "now" ? "chat:queue.sendNowFailed" : "chat:queue.steerFailed"), "error");
	});
}

interface ModeButtonProps {
	mode: QueueMode;
	label: string;
	title: string;
	keys: string;
	primary?: boolean;
}

function ModeButton({ mode, label, title, keys, primary }: ModeButtonProps) {
	return (
		<button
			type="button"
			className={`composer-queue-btn flex-1 md:flex-none ${primary ? "is-primary" : ""}`}
			title={`${title} (${keys})`}
			aria-label={label}
			data-queue-mode={mode}
			onMouseDown={(e) => e.preventDefault()}
			onClick={() => submitComposer(mode)}
		>
			<span>{label}</span>
			<kbd className="shortcut-key hidden md:inline-block">{keys}</kbd>
		</button>
	);
}

export function ComposerQueueBar() {
	const { t } = useTranslation("chat");
	if (!(replying() && composerHasText.value)) return null;
	return (
		<fieldset className="composer-queue-bar m-0 border-0 min-w-0" aria-label={t("queue.barLabel")}>
			<span className="composer-queue-hint hidden md:inline">{t("queue.barHint")}</span>
			<ModeButton
				mode="wait"
				label={t("queue.modeWait")}
				title={t("queue.modeWaitTitle")}
				keys={shortcutText("queueMessage")}
				primary
			/>
			<ModeButton
				mode="steer"
				label={t("queue.steer")}
				title={t("queue.steerTitle")}
				keys={shortcutText("steerQueued")}
			/>
			<ModeButton
				mode="now"
				label={t("queue.sendNow")}
				title={t("queue.sendNowTitle")}
				keys={shortcutText("sendQueuedNow")}
			/>
		</fieldset>
	);
}

export function mountComposerQueueBar(): void {
	const composer = S.$("chatComposer");
	if (!composer || S.$("composerQueueBarMount")) return;
	const mount = document.createElement("div");
	mount.id = "composerQueueBarMount";
	composer.prepend(mount);
	render(<ComposerQueueBar />, mount);
	syncComposerHasText();
}
