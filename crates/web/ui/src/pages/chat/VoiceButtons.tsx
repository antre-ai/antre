// ── Dictation and conversation mode, in the composer ─────────

import type { VNode } from "preact";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { dictationSupport, micPhase, toggleConversationMode, toggleDictation, vadPhase } from "../../voice-input";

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
				label={t("settings:voice.vad")}
				title={phase === "off" ? t("vadTooltip") : t("vadStopTooltip")}
				pressed={phase !== "off"}
				disabled={!connected.value}
				onClick={toggleConversationMode}
			/>
		</span>
	);
}
