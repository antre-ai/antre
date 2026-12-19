// ── Voice section ────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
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
import type { RpcResponse } from "./_shared";
import { SettingsSectionPage } from "./SettingsSectionPage";
import {
	AddVoiceProviderModal,
	voiceSelectedProvider,
	voiceSelectedProviderData,
	voiceShowAddModal,
} from "./VoiceModals";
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

function openProviderDialog(provider: VoiceProviderData): void {
	voiceSelectedProvider.value = provider.id;
	voiceSelectedProviderData.value = provider;
	voiceShowAddModal.value = true;
}

export function VoiceSection(): VNode {
	const [allProviders, setAllProviders] = useState<VoiceProviders>({ tts: [], stt: [] });
	const [voiceLoading, setVoiceLoading] = useState(true);
	const [voxtralReqs, setVoxtralReqs] = useState<VoxtralRequirements | null>(null);
	const [personas, setPersonas] = useState<VoicePersonaResponse[]>([]);
	const [activeTab, setActiveTab] = useState<VoiceTab>("stt");
	const tests = useVoiceTests();

	function fetchVoiceStatus(options?: { silent?: boolean }): void {
		if (!options?.silent) setVoiceLoading(true);
		Promise.all([fetchVoiceProviders(), sendRpc("voice.config.voxtral_requirements", {})])
			.then(([providers, voxtral]) => {
				const provRes = providers as RpcResponse;
				const voxtralRes = voxtral as RpcResponse;
				if (provRes?.ok) setAllProviders((provRes.payload as VoiceProviders) || { tts: [], stt: [] });
				if (voxtralRes?.ok) setVoxtralReqs(voxtralRes.payload as VoxtralRequirements);
			})
			.catch(() => undefined)
			.finally(() => {
				if (!options?.silent) setVoiceLoading(false);
			});
	}

	async function fetchPersonas(): Promise<void> {
		try {
			const result = await listVoicePersonas();
			setPersonas(result.personas || []);
		} catch (_err) {
			/* ignore */
		}
	}

	useEffect(() => {
		if (connected.value) {
			fetchVoiceStatus();
			fetchPersonas();
		}
	}, [connected.value]);

	if (voiceLoading || !connected.value) {
		return (
			<SettingsSectionPage title={t("settings:voice.title")}>
				<Loading block label={connected.value ? undefined : t("common:status.connecting")} />
			</SettingsSectionPage>
		);
	}

	const refresh = (): void => fetchVoiceStatus({ silent: true });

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
						providers={allProviders[activeTab]}
						tests={tests}
						onChanged={refresh}
					/>
				) : null}
				{activeTab === "personas" ? (
					<>
						<p className="m-0 text-small text-ink-muted">{t("settings:voice.personasIntro")}</p>
						<VoicePersonasPanel personas={personas} onChanged={() => void fetchPersonas()} />
					</>
				) : null}
				{activeTab === "input" ? <VoiceInputPanel /> : null}
			</TabPanel>

			<AddVoiceProviderModal
				unconfiguredProviders={[...allProviders.stt, ...allProviders.tts].filter((provider) => !provider.available)}
				voxtralReqs={voxtralReqs}
				onSaved={() => {
					fetchVoiceStatus();
					voiceShowAddModal.value = false;
					voiceSelectedProvider.value = null;
					voiceSelectedProviderData.value = null;
				}}
			/>
		</SettingsSectionPage>
	);
}

// ── Providers of one direction ───────────────────────────────

interface VoiceProvidersPanelProps {
	type: VoiceDirection;
	providers: VoiceProviderData[];
	tests: VoiceTests;
	/** Reads the providers again, without hiding them meanwhile. */
	onChanged: () => void;
}

function VoiceProvidersPanel({ type, providers, tests, onChanged }: VoiceProvidersPanelProps): VNode {
	const [saving, setSaving] = useState<string | null>(null);
	const { testing, results, run } = tests;
	const texts = DIRECTION_TEXTS[type];

	function toggle(provider: VoiceProviderData, enabled: boolean): void {
		setSaving(provider.id);
		toggleVoiceProvider(provider.id, enabled, type)
			.then((r: unknown) => {
				const res = r as RpcResponse;
				if (!res?.ok) {
					showToast((res?.error as { message?: string })?.message || t("settings:voice.toggleFailed"), "error");
					return;
				}
				showToast(
					t(enabled ? "settings:voice.providerEnabled" : "settings:voice.providerDisabled", { name: provider.name }),
					"success",
				);
				onChanged();
			})
			.catch((err: Error) => showToast(err.message, "error"))
			.finally(() => setSaving(null));
	}

	return (
		<>
			<p className="m-0 text-small text-ink-muted">{t(texts.intro)}</p>
			{gon.get(`${type}_enabled`) === false ? (
				<Notice>
					<RichText text={t(texts.disabled)} />
				</Notice>
			) : null}
			{providers.length > 0 ? (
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
							onConfigure={() => openProviderDialog(provider)}
							onTest={() => run(provider.id, type)}
							onSetPreferred={
								type === "tts"
									? () => void sendRpc("tts.setProvider", { provider: provider.id }).then(onChanged)
									: undefined
							}
						/>
					))}
				</List>
			) : null}
		</>
	);
}
