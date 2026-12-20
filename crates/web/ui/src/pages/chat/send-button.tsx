// ── The button that sends the message, or stops the reply ───

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { IconButton } from "../../components/ui/IconButton";
import { sendRpc } from "../../helpers";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import * as S from "../../state";

interface StoppableReply {
	sessionKey: string;
	/** Asked to stop, not stopped yet. */
	stopping: boolean;
}

/** The reply that the button stops. Without one, it sends. */
const reply = signal<StoppableReply | null>(null);

export function setComposerStopButton(active: boolean, sessionKey: string = S.activeSessionKey): void {
	const running = reply.peek();
	if (active && running?.sessionKey === sessionKey && !running.stopping) return;
	reply.value = active ? { sessionKey, stopping: false } : null;
}

/** Stops the reply of the open session. Returns false when none runs. */
export function stopReply(): boolean {
	const running = reply.peek();
	if (!running) return false;
	if (running.stopping || !connected.peek()) return true;
	const stopping = { ...running, stopping: true };
	reply.value = stopping;
	void sendRpc("chat.abort", { sessionKey: running.sessionKey }).then((res) => {
		if (!res.ok && reply.peek() === stopping) reply.value = running;
	});
	return true;
}

export function SendButton({ onSend }: { onSend: () => void }): VNode {
	const { t } = useTranslation("chat");
	const running = reply.value;
	const label = running ? t(running.stopping ? "page.stopping" : "ui.stop") : t("common:actions.send");
	return (
		<IconButton
			id="sendBtn"
			icon={running ? "stop" : "arrow-up"}
			size="md"
			label={label}
			className="composer-send"
			// Larger than the buttons beside it: the main action of the page.
			data-any-height
			busy={running?.stopping}
			disabled={!connected.value}
			data-mode={running ? "stop" : "send"}
			data-stop-session-key={running?.sessionKey ?? ""}
			onClick={() => void (stopReply() || onSend())}
		/>
	);
}
