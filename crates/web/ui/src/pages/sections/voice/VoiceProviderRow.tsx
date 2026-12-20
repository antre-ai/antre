import type { VNode } from "preact";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Switch } from "../../../components/ui/Checkbox";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRow } from "../../../components/ui/List";
import { t } from "../../../i18n";
import { voiceProviderDescription, voiceProviderStatus } from "../../../voice-provider-text";
import type { VoiceDirection, VoiceProviderData, VoiceTesting, VoiceTestResult } from "./types";
import { VoiceTestButton, VoiceTestOutcome } from "./VoiceTest";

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
			nameActions
			actions={
				<>
					{onSetPreferred && enabled && !preferred ? (
						<IconButton icon="pin" label={t("settings:voice.setPreferred")} onClick={onSetPreferred} />
					) : null}
					<Button size="sm" onClick={onConfigure}>
						{t("common:actions.configure")}
					</Button>
					{available && enabled ? <VoiceTestButton type={type} testing={testing} onTest={onTest} /> : null}
					{available ? <Switch label={name} hideLabel checked={!!enabled} busy={saving} onChange={onToggle} /> : null}
				</>
			}
		>
			<VoiceTestOutcome type={type} testing={testing} result={result} />
		</ListRow>
	);
}
