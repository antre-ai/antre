// The answer of a command can come once another session, or another page, is open: it belongs to the session that asked.

import { chatAddMsg } from "../../chat-ui";
import { t } from "../../i18n";
import { sessionDisplayName } from "../../sessions/session-label";
import * as S from "../../state";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";

export interface CommandPlace {
	/** The session that the command is for. */
	key: string;
	/** Whether its thread is on screen. */
	isOpen: () => boolean;
	/** In the thread of the session, else in a toast that names it. */
	say: (kind: "system" | "error", text: string) => HTMLElement | null;
}

/** Whether the thread of the session is on screen: not while another page is. */
export function isSessionOpen(key: string): boolean {
	return S.activeSessionKey === key && S.chatMsgBox !== null;
}

/** Where a command is given: asked before the request, it says where the answer goes. */
export function commandPlace(): CommandPlace {
	const key = S.activeSessionKey;
	const isOpen = () => isSessionOpen(key);
	return {
		key,
		isOpen,
		say(kind, text) {
			if (isOpen()) return chatAddMsg(kind, text);
			const session = sessionDisplayName(sessionStore.getByKey(key) ?? { key });
			// The other lines are facts to read in the thread.
			const answer = text.split("\n", 1)[0];
			showToast(t("chat:slash.answerIn", { session, answer }), kind === "error" ? "error" : "success");
			return null;
		},
	};
}
