// ── Dictation and conversation mode, in the composer ─────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { StatusDot } from "../../components/ui/Badge";
import { IconButton } from "../../components/ui/IconButton";
import { tipAttributes } from "../../components/ui/Tooltip";
import { formatDuration } from "../../format";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { dictationSupport, micPhase, toggleConversationMode, toggleDictation, vadPhase } from "../../voice-input";
import { useNow } from "./use-now";
import { VoiceNoteBar, voiceNoteBusy, voiceNoteState } from "./VoiceNote";

const MIC_TITLES = {
	idle: "micTooltip",
	starting: "micStarting",
	recording: "micStopAndSend",
	transcribing: "voiceTranscribing",
};

export function MicButton(): VNode | null {
	const { t } = useTranslation("chat");
	const support = dictationSupport.value;
	if (support === "off") return null;
	const ready = support === "ready";
	const phase = micPhase.value;
	const recording = phase === "recording";
	return (
		<span className="voice-button" data-hears={recording ? "true" : undefined}>
			<IconButton
				id="micBtn"
				icon={recording ? "stop" : "mic"}
				label={t("voiceInput")}
				title={ready ? t(MIC_TITLES[phase]) : t("micSetup")}
				data-setup={ready ? "" : "needed"}
				pressed={recording}
				busy={phase === "starting" || phase === "transcribing"}
				disabled={ready && !connected.value}
				onClick={toggleDictation}
			/>
		</span>
	);
}

export function ConversationModeButton(): VNode | null {
	const { t } = useTranslation("chat");
	if (dictationSupport.value !== "ready") return null;
	const phase = vadPhase.value;
	return (
		<span className="voice-button" data-hears={phase === "speech" ? "true" : undefined}>
			<IconButton
				id="vadBtn"
				icon="waveform"
				label={t("vadLabel")}
				title={phase === "off" ? t("vadTooltip") : t("vadStopTooltip")}
				pressed={phase !== "off"}
				disabled={!connected.value}
				onClick={toggleConversationMode}
			/>
		</span>
	);
}

function RecordingTime(): VNode {
	const [start] = useState(Date.now);
	const seconds = Math.floor((useNow(true) - start) / 1000);
	return (
		<span className="dictation__time">
			<StatusDot tone="error" />
			{seconds > 0 ? formatDuration(seconds * 1000) : null}
		</span>
	);
}

/** The note being recorded, at the top of the composer that its text goes to. */
export function Dictation(): VNode | null {
	const { t } = useTranslation("chat");
	const note = voiceNoteState.value;
	if (!note) return null;
	return (
		<div className="dictation" {...tipAttributes(voiceNoteBusy() ? t("voiceNote.escHint") : undefined)}>
			{note.phase === "recording" ? <RecordingTime /> : null}
			<VoiceNoteBar />
		</div>
	);
}
