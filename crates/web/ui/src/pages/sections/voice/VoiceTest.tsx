// The test of a voice provider, in its row: on the Voice page and in the first setup.

import type { VNode } from "preact";
import { StatusDot } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { FormMessage } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import type { VoiceDirection, VoiceTesting, VoiceTestResult } from "./types";

interface VoiceTestButtonProps {
	type: VoiceDirection;
	/** The test that runs on this provider. */
	testing: VoiceTesting | null;
	/** Another provider is being tested. */
	disabled?: boolean;
	onTest: () => void;
}

export function VoiceTestButton({ type, testing, disabled, onTest }: VoiceTestButtonProps): VNode {
	const recording = testing?.phase === "recording";
	const label = recording ? "settings:voice.stop" : testing ? "settings:voice.testing" : "common:actions.test";
	return (
		<Button
			size="sm"
			icon={recording ? "stop" : undefined}
			busy={!!testing && !recording}
			disabled={disabled}
			onClick={onTest}
			title={t(type === "tts" ? "settings:voice.testVoiceOutput" : "settings:voice.testVoiceInput")}
		>
			{t(label)}
		</Button>
	);
}

interface VoiceTestOutcomeProps extends Pick<VoiceTestButtonProps, "type" | "testing"> {
	result: VoiceTestResult | undefined;
}

/** The body of the row. Draw it from the start: a status is read aloud only in a place that was there before. */
export function VoiceTestOutcome({ type, testing, result }: VoiceTestOutcomeProps): VNode {
	const phase = testing?.phase;
	let success = "";
	if (result?.text) success = t("settings:voice.transcribed", { text: result.text });
	else if (result?.success) success = t("settings:voice.audioSuccess");
	return (
		<>
			{type === "stt" ? (
				<StatusDot tone="error" live>
					{phase === "recording" ? t("settings:voice.speakNow") : ""}
				</StatusDot>
			) : null}
			{phase === "transcribing" ? <Loading label={t("settings:voice.transcribing")} /> : null}
			{phase === "testing" && type === "tts" ? <Loading label={t("settings:voice.playingAudio")} /> : null}
			<FormMessage error={result?.error} success={success} />
		</>
	);
}
