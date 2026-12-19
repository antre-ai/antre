// ── Voice section ────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { List } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { connected } from "../../signals";
import { showToast } from "../../ui";
import {
	fetchVoiceProviders,
	listVoicePersonas,
	toggleVoiceProvider,
	type VoicePersonaResponse,
} from "../../voice-utils";
import { type RpcResponse, refusalText } from "./_shared";
import { SettingsSectionPage } from "./SettingsSectionPage";
import { VoiceProviderDialog } from "./VoiceModals";
import type { VoiceDirection, VoiceProviderData, VoxtralRequirements } from "./voice/types";
import { useVoiceTests, type VoiceTests } from "./voice/use-voice-tests";
import { VoiceInputPanel } from "./voice/VoiceInputPanel";
import { VoicePersonasPanel } from "./voice/VoicePersonasPanel";
import { VoiceProviderRow } from "./voice/VoiceProviderRow";

interface VoiceProviders {
	tts: VoiceProviderData[];
	stt: VoiceProviderData[];
}

type VoiceTab = VoiceDirection | "personas" | "input";

const TABS_ID = "voice";

const DIRECTION_TEXTS: Record<VoiceDirection, { name: string; intro: string; disabled: string }> = {
	stt: { name: "settings:voice.tabStt", intro: "settings:voice.sttIntro", disabled: "settings:voice.sttDisabled" },
	tts: { name: "settings:voice.tabTts", intro: "settings:voice.ttsIntro", disabled: "settings:voice.ttsDisabled" },
};

export function VoiceSection(): VNode {
	/** Null when the server did not give them. */
	const [allProviders, setAllProviders] = useState<VoiceProviders | null>(null);
	const [providersFailed, setProvidersFailed] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [configuring, setConfiguring] = useState<VoiceProviderData | null>(null);
	const [voxtralReqs, setVoxtralReqs] = useState<VoxtralRequirements | null>(null);
	const [personas, setPersonas] = useState<VoicePersonaResponse[] | null>(null);
	const [personasFailed, setPersonasFailed] = useState(false);
	const [activeTab, setActiveTab] = useState<VoiceTab>("stt");
	const tests = useVoiceTests();
	const lastFetch = useRef(0);
	const lastPersonasFetch = useRef(0);

	async function fetchVoiceStatus(): Promise<void> {
		lastFetch.current += 1;
		const thisFetch = lastFetch.current;
		const [providers, voxtral] = (await Promise.all([
			fetchVoiceProviders(),
			sendRpc("voice.config.voxtral_requirements", {}),
		]).catch(() => [])) as RpcResponse[];
		if (thisFetch !== lastFetch.current) return;
		if (providers?.ok) setAllProviders((providers.payload as VoiceProviders) || { tts: [], stt: [] });
		if (voxtral?.ok) setVoxtralReqs(voxtral.payload as VoxtralRequirements);
		// A fetch that ends with the connection is made again by the next one.
		if (!(providers?.ok || connected.value)) return;
		setProvidersFailed(!providers?.ok);
		setLoaded(true);
	}

	async function fetchPersonas(): Promise<void> {
		lastPersonasFetch.current += 1;
		const thisFetch = lastPersonasFetch.current;
		const answer = await listVoicePersonas().catch(() => null);
		if (thisFetch !== lastPersonasFetch.current) return;
		if (answer) setPersonas(answer.personas || []);
		if (answer || connected.value) setPersonasFailed(!answer);
	}

	useEffect(() => {
		if (connected.value) {
			void fetchVoiceStatus();
			void fetchPersonas();
		}
	}, [connected.value]);

	// Once loaded, the page stays through a lost connection: what is typed in its dialogs would go with it.
	if (!loaded) {
		return (
			<SettingsSectionPage title={t("settings:voice.title")}>
				<Loading block label={connected.value ? undefined : t("common:status.connecting")} />
			</SettingsSectionPage>
		);
	}

	return (
		<SettingsSectionPage title={t("settings:voice.title")}>
			<TabBar<VoiceTab>
				label={t("settings:voice.title")}
				idBase={TABS_ID}
				active={activeTab}
				onChange={setActiveTab}
				tabs={[
					{ id: "stt", label: t("settings:voice.tabStt") },
					{ id: "tts", label: t("settings:voice.tabTts") },
					{ id: "personas", label: t("settings:voice.tabPersonas") },
					{ id: "input", label: t("settings:voice.tabInput") },
				]}
			/>

			<TabPanel idBase={TABS_ID} tab={activeTab} className="flex flex-col gap-4">
				{activeTab === "stt" || activeTab === "tts" ? (
					<VoiceProvidersPanel
						key={activeTab}
						type={activeTab}
						providers={allProviders?.[activeTab] ?? null}
						failed={providersFailed}
						tests={tests}
						onConfigure={setConfiguring}
						onChanged={fetchVoiceStatus}
					/>
				) : null}
				{activeTab === "personas" ? (
					<>
						<p className="m-0 text-small text-ink-muted">{t("settings:voice.personasIntro")}</p>
						{personasFailed ? <LoadFailure text={t("settings:voice.personasFailed")} onRetry={fetchPersonas} /> : null}
						{personas ? <VoicePersonasPanel personas={personas} onChanged={fetchPersonas} /> : null}
						{personas || personasFailed ? null : <Loading block />}
					</>
				) : null}
				{activeTab === "input" ? <VoiceInputPanel /> : null}
			</TabPanel>

			{configuring ? (
				<VoiceProviderDialog
					key={configuring.id}
					provider={configuring}
					voxtralReqs={voxtralReqs}
					onClose={() => setConfiguring(null)}
					onSaved={fetchVoiceStatus}
				/>
			) : null}
		</SettingsSectionPage>
	);
}

function LoadFailure({ text, onRetry }: { text: string; onRetry: () => Promise<void> }): VNode {
	return (
		<Notice
			tone="error"
			actions={
				<Button size="sm" onClick={() => void onRetry()}>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{text}
		</Notice>
	);
}

// ── Providers of one direction ───────────────────────────────

interface VoiceProvidersPanelProps {
	type: VoiceDirection;
	providers: VoiceProviderData[] | null;
	/** The last read was refused: what is here may be out of date. */
	failed: boolean;
	tests: VoiceTests;
	onConfigure: (provider: VoiceProviderData) => void;
	/** Reads the providers again, without hiding them meanwhile. */
	onChanged: () => Promise<void>;
}

function VoiceProvidersPanel({
	type,
	providers,
	failed,
	tests,
	onConfigure,
	onChanged,
}: VoiceProvidersPanelProps): VNode {
	const [saving, setSaving] = useState<string | null>(null);
	const { testing, results, run } = tests;
	const texts = DIRECTION_TEXTS[type];

	function toggle(provider: VoiceProviderData, enabled: boolean): void {
		setSaving(provider.id);
		toggleVoiceProvider(provider.id, enabled, type)
			.then((r: unknown) => {
				const res = r as RpcResponse;
				if (!res?.ok) {
					showToast(refusalText(res, t("settings:voice.toggleFailed")), "error");
					return;
				}
				showToast(
					t(enabled ? "settings:voice.providerEnabled" : "settings:voice.providerDisabled", { name: provider.name }),
					"success",
				);
				void onChanged();
			})
			.catch((err: Error) => showToast(err.message, "error"))
			.finally(() => setSaving(null));
	}

	async function prefer(provider: VoiceProviderData): Promise<void> {
		const res = (await sendRpc("tts.setProvider", { provider: provider.id })) as RpcResponse;
		if (!res?.ok) {
			showToast(refusalText(res, t("settings:voice.toggleFailed")), "error");
			return;
		}
		await onChanged();
	}

	return (
		<>
			<p className="m-0 text-small text-ink-muted">{t(texts.intro)}</p>
			{gon.get(`${type}_enabled`) === false ? (
				<Notice>
					<RichText text={t(texts.disabled)} />
				</Notice>
			) : null}
			{failed ? <LoadFailure text={t("settings:voice.providersFailed")} onRetry={onChanged} /> : null}
			{providers?.length ? (
				<List label={t(texts.name)}>
					{providers.map((provider) => (
						<VoiceProviderRow
							key={provider.id}
							provider={provider}
							type={type}
							saving={saving === provider.id}
							testing={testing?.id === provider.id && testing.type === type ? testing : null}
							result={results[provider.id]}
							onToggle={(enabled) => toggle(provider, enabled)}
							onConfigure={() => onConfigure(provider)}
							onTest={() => run(provider.id, type)}
							onSetPreferred={type === "tts" ? () => void prefer(provider) : undefined}
						/>
					))}
				</List>
			) : null}
		</>
	);
}
