// ── Actions under a finished reply ──────────────────────────

import { useEffect, useState } from "preact/hooks";
import { CopyButton } from "../../../components/ui/CopyButton";
import { IconButton } from "../../../components/ui/IconButton";
import { MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import * as gon from "../../../gon";
import { CHAT_SEND_TIMEOUT_MS, sendRpc } from "../../../helpers";
import { t, useTranslation } from "../../../i18n";
import { type FeedbackSignal, feedbackAvailable, sendFeedback } from "../../../message-feedback";
import { generateVoice } from "../../../message-voice";
import { sessionMediaUrl } from "../../../session-media";
import { showToast } from "../../../ui";
import { regenerateLastTurn } from "../rewind";
import type { AssistantItem } from "./model";
import { updateItem } from "./store";

interface ReplyActionsProps {
	item: AssistantItem;
	sessionKey: string;
}

function failureText(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

async function askAgain(sessionKey: string, text: string): Promise<void> {
	const res = await sendRpc("chat.send", { text, _session_key: sessionKey }, CHAT_SEND_TIMEOUT_MS);
	if (!res.ok) showToast(res.error?.message || t("chat:msgActions.retryFailed"), "error");
}

function retryMenu(sessionKey: string): MenuSpec {
	return {
		label: t("common:actions.retry"),
		items: [
			{
				id: "regenerate",
				label: t("chat:msgActions.regenerate"),
				icon: "refresh",
				onSelect: () => {
					regenerateLastTurn(sessionKey).catch((err: unknown) =>
						showToast(failureText(err, t("chat:msgActions.regenerateFailed")), "error"),
					);
				},
			},
			{
				id: "details",
				label: t("chat:msgActions.addDetails"),
				icon: "list-plus",
				onSelect: () => void askAgain(sessionKey, t("chat:msgActions.addDetailsPrompt")),
			},
			{
				id: "concise",
				label: t("chat:msgActions.concise"),
				icon: "list-minus",
				onSelect: () => void askAgain(sessionKey, t("chat:msgActions.concisePrompt")),
			},
		],
	};
}

/** Reads the reply out when no recording came with it; the player then shows above the text. */
function VoiceButton({ item, sessionKey }: ReplyActionsProps) {
	const [state, setState] = useState<"idle" | "busy" | "done">("idle");
	if (!item.text.trim() || gon.get("tts_enabled") === false) return null;
	if (item.audioSrc && state === "idle") return null;
	const generate = async () => {
		setState("busy");
		try {
			const voice = await generateVoice({ sessionKey, runId: item.runId, messageIndex: item.historyIndex });
			setState("done");
			updateItem(item.id, "assistant", () => ({
				audioSrc: sessionMediaUrl(sessionKey, voice.audio),
				audioAutoplay: true,
				ttsProvider: voice.ttsProvider,
			}));
		} catch (err) {
			setState("idle");
			showToast(failureText(err, t("chat:msgActions.voiceFailed")), "error");
		}
	};
	if (state === "done") {
		const label = t("chat:msgActions.voiceGenerated");
		return <IconButton icon="check" label={label} disabledReason={label} />;
	}
	return (
		<IconButton
			icon="speaker"
			label={t(state === "busy" ? "chat:msgActions.generatingVoice" : "chat:msgActions.voiceIt")}
			busy={state === "busy"}
			onClick={() => void generate()}
		/>
	);
}

/** Only for a reply with a run: an older one cannot be tied to the trace a score goes to. */
function FeedbackButtons({ runId, sessionKey }: { runId: string; sessionKey: string }) {
	const [shown, setShown] = useState(false);
	const [given, setGiven] = useState<FeedbackSignal | null>(null);
	useEffect(() => {
		let gone = false;
		void feedbackAvailable().then((available) => {
			if (!gone) setShown(available);
		});
		return () => {
			gone = true;
		};
	}, []);
	if (!shown) return null;
	const rate = async (signal: FeedbackSignal) => {
		// A second press on the same thumb withdraws the opinion.
		const next = given === signal ? null : signal;
		try {
			await sendFeedback(sessionKey, runId, next);
			setGiven(next);
		} catch (err) {
			showToast(failureText(err, t("chat:feedback.failed")), "error");
		}
	};
	return (
		<>
			<IconButton
				icon="thumbs-up"
				label={t("chat:feedback.good")}
				pressed={given === "positive"}
				onClick={() => void rate("positive")}
			/>
			<IconButton
				icon="thumbs-down"
				label={t("chat:feedback.bad")}
				pressed={given === "negative"}
				onClick={() => void rate("negative")}
			/>
		</>
	);
}

export function ReplyActions({ item, sessionKey }: ReplyActionsProps) {
	useTranslation("chat");
	const forkHere = async () => {
		const res = await sendRpc("sessions.fork", {
			key: sessionKey,
			...(item.historyIndex === undefined ? {} : { forkPoint: item.historyIndex + 1 }),
		});
		if (res.ok) showToast(t("chat:msgActions.forked"), "success");
		else showToast(res.error?.message || t("chat:slash.forkFailed"), "error");
	};
	return (
		<div className="msg-action-bar" data-testid="reply-actions">
			{item.text.trim() ? <CopyButton iconOnly text={item.text} label={t("chat:msgActions.copyMd")} /> : null}
			<MenuButton icon="refresh" label={t("common:actions.retry")} getMenu={() => retryMenu(sessionKey)} />
			<VoiceButton item={item} sessionKey={sessionKey} />
			{item.runId ? <FeedbackButtons runId={item.runId} sessionKey={sessionKey} /> : null}
			<IconButton icon="fork" label={t("chat:msgActions.fork")} onClick={() => void forkHere()} />
		</div>
	);
}
