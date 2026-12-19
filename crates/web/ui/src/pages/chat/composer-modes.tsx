// ── Sending while a reply runs ──────────────────────────────
//
// Enter queues the message until the reply ends, Alt+Enter steers the
// running reply with it, Mod+Enter stops the reply and sends it now. With
// an empty message box the same keys act on the next queued message.

import { t as translate } from "../../i18n";
import { hasPendingAttachments } from "../../media-drop";
import * as S from "../../state";
import { activeSession } from "../../stores/session-store";
import { showToast } from "../../ui";
import { sendChat } from "./chat-send";
import { applyQueueMode, nextActionableQueued, type QueueMode } from "./queue";
import { isMac } from "./shortcut-keys";

function replying(): boolean {
	return activeSession.value?.replying.value === true;
}

/** The queue mode an Enter key press asks for. */
function queueModeForKey(e: KeyboardEvent): QueueMode {
	const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
	if (mod && !e.altKey) return "now";
	if (e.altKey && !e.metaKey && !e.ctrlKey) return "steer";
	return "wait";
}

/** Held since the button of a request, which gave the focus back to the message, Enter sends nothing. */
export function submitWithKey(e: KeyboardEvent): void {
	if (!e.repeat) submitComposer(queueModeForKey(e));
}

/** Send the message box, or act on the next queued message when it is empty. */
function submitComposer(mode: QueueMode): void {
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
