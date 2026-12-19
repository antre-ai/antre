import { Badge, StatusDot } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Switch } from "../../../components/ui/Checkbox";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRow } from "../../../components/ui/List";
import { FormMessage } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { voiceProviderDescription, voiceProviderStatus } from "../../../voice-provider-text";
import type { VoiceDirection, VoiceProviderData, VoiceTestResult, VoiceTesting } from "./types";
import type { VNode } from "preact";

interface VoiceProviderRowProps {
	provider: VoiceProviderData;
	type: VoiceDirection;
	saving: boolean;
	/** The test that runs on this provider. */
	testing: VoiceTesting | null;
	result: VoiceTestResult | undefined;
	onToggle: (enabled: boolean) => void;
	onConfigure: () => void;
	onTest: () => void;
	onSetPreferred?: () => void;
}

const KEY_SOURCES: Record<string, string> = {
	env: "settings:voice.keyFromEnv",
	llm_provider: "settings:voice.keyFromLlmProvider",
};

/** What is missing on a provider that runs on this machine, for its badge. */
function missingPart(status: string | undefined): string {
	if (!status || status === "binary_missing") return t("settings:voice.notInstalled");
	return voiceProviderStatus(status);
}

function rowDetails(provider: VoiceProviderData, type: VoiceDirection): string[] {
	const { id, settingsSummary, binaryPath, available, status, keySource } = provider;
	const sourceKey = keySource ? KEY_SOURCES[keySource] : undefined;
	const advice = available || !status ? "" : voiceProviderStatus(status, id);
	const summaryLabel = type === "tts" ? t("settings:voice.voiceLabel") : t("common:header.settings");
	return [
		voiceProviderDescription(id),
		settingsSummary ? t("settings:voice.settingsSummary", { label: summaryLabel, summary: settingsSummary }) : "",
		sourceKey ? t(sourceKey) : "",
		binaryPath ? t("settings:voice.foundAt", { path: binaryPath }) : "",
		advice === voiceProviderStatus(status) ? "" : advice,
	].filter(Boolean);
}

/** A voice provider: its state, its test and its switch. */
export function VoiceProviderRow({
	provider,
	type,
	saving,
	testing,
	result,
	onToggle,
	onConfigure,
	onTest,
	onSetPreferred,
}: VoiceProviderRowProps): VNode {
	const { name, available, enabled, preferred, category, status } = provider;
	const isLocal = category === "local";
	return (
		<ListRow
			title={name}
			badges={
				<>
					{type === "tts" && preferred ? <Badge tone="accent">{t("settings:voice.preferredBadge")}</Badge> : null}
					{isLocal ? <Badge outline>{t("settings:voice.localBadge")}</Badge> : null}
					{isLocal && !available ? <Badge tone="warn">{missingPart(status)}</Badge> : null}
				</>
			}
			meta={rowDetails(provider, type).map((line) => <div key={line}>{line}</div>)}
			actions={
				<>
					{onSetPreferred && enabled && !preferred ? (
						<IconButton icon="pin" label={t("settings:voice.setPreferred")} onClick={onSetPreferred} />
					) : null}
					<Button size="sm" onClick={onConfigure}>
						{t("common:actions.configure")}
					</Button>
					{available && enabled ? <TestButton type={type} testing={testing} onTest={onTest} /> : null}
					{available ? <Switch label={name} hideLabel checked={!!enabled} busy={saving} onChange={onToggle} /> : null}
				</>
			}
		>
			<TestOutcome {...{ type, testing, result }} />
		</ListRow>
	);
}

function TestButton({ type, testing, onTest }: Pick<VoiceProviderRowProps, "type" | "testing" | "onTest">): VNode {
	const recording = testing?.phase === "recording";
	const label = recording ? "settings:voice.stop" : testing ? "settings:voice.testing" : "common:actions.test";
	return (
		<Button
			size="sm"
			icon={recording ? "stop" : undefined}
			busy={!!testing && !recording}
			onClick={onTest}
			title={t(type === "tts" ? "settings:voice.testVoiceOutput" : "settings:voice.testVoiceInput")}
		>
			{t(label)}
		</Button>
	);
}

function spokenResult({ text, success }: VoiceTestResult): string | null {
	if (text) return t("settings:voice.transcribed", { text });
	return success ? t("settings:voice.audioSuccess") : null;
}

/** Its messages wait empty in the row: a status that comes with its text is not read out. */
function TestOutcome({ type, testing, result }: Pick<VoiceProviderRowProps, "type" | "testing" | "result">): VNode {
	const phase = testing?.phase;
	return (
		<>
			{type === "stt" ? (
				<StatusDot tone="error" live>
					{phase === "recording" ? t("settings:voice.speakNow") : ""}
				</StatusDot>
			) : null}
			{phase === "transcribing" ? <Loading label={t("settings:voice.transcribing")} /> : null}
			{phase === "testing" && type === "tts" ? <Loading label={t("settings:voice.playingAudio")} /> : null}
			<FormMessage error={result?.error} success={result ? spokenResult(result) : null} />
		</>
	);
}
