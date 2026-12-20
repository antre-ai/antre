// ── Voice step (TTS/STT configuration) ───────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { t } from "../../i18n";
import type { VoiceDirection, VoiceProviderData } from "../../pages/sections/voice/types";
import { useVoiceTests, type VoiceTests } from "../../pages/sections/voice/use-voice-tests";
import { VoiceTestButton, VoiceTestOutcome } from "../../pages/sections/voice/VoiceTest";
import { reasonOf } from "../../refusal";
import type { RpcResponse } from "../../types";
import { voiceProviderDescription, voiceProviderHint } from "../../voice-provider-text";
import {
	fetchVoiceProviders,
	saveVoiceKey,
	saveVoiceSettings,
	toggleVoiceProvider,
	VOICE_COUNTERPART_IDS,
} from "../../voice-utils";
import { ErrorPanel, ensureWsConnected, Step, StepActions } from "../shared";

// ── Types ───────────────────────────────────────────────────

interface VoiceProviders {
	tts: VoiceProviderData[];
	stt: VoiceProviderData[];
}

// ── OnboardingVoiceRow ──────────────────────────────────────

interface OnboardingVoiceRowProps {
	provider: VoiceProviderData;
	type: VoiceDirection;
	configuring: string | null;
	apiKey: string;
	setApiKey: (v: string) => void;
	baseUrl: string;
	setBaseUrl: (v: string) => void;
	saving: boolean;
	error: string | null;
	onSaveKey: (e: Event) => void;
	onStartConfigure: (id: string) => void;
	onCancelConfigure: () => void;
	tests: VoiceTests;
	onTest: () => void;
}

function OnboardingVoiceRow({
	provider,
	type,
	configuring,
	apiKey,
	setApiKey,
	baseUrl,
	setBaseUrl,
	saving,
	error,
	onSaveKey,
	onStartConfigure,
	onCancelConfigure,
	tests,
	onTest,
}: OnboardingVoiceRowProps): VNode {
	const isConfiguring = configuring === provider.id;
	const supportsBaseUrl = provider.capabilities?.baseUrl === true;
	const keySourceLabel =
		provider.keySource === "env"
			? t("onboarding:voice.fromEnv")
			: provider.keySource === "llm_provider"
				? t("onboarding:voice.fromLlmProvider")
				: "";

	const testing = tests.testing?.id === provider.id && tests.testing.type === type ? tests.testing : null;
	const result = tests.results[provider.id];
	const description = voiceProviderDescription(provider.id);
	const keyHelp = provider.keyUrl ? (
		<RichText
			text={t("providers:keyHelp.getKeyAt", { label: provider.keyUrlLabel || provider.keyUrl })}
			href={provider.keyUrl}
		/>
	) : null;

	return (
		<ListRow
			title={provider.name}
			badges={
				<>
					{provider.available ? (
						<Badge tone="ok">{t("common:status.configured")}</Badge>
					) : (
						<Badge tone="warn">{t("onboarding:voice.needsKey")}</Badge>
					)}
					{keySourceLabel ? <span className="text-caption text-ink-muted">{keySourceLabel}</span> : null}
				</>
			}
			meta={
				<>
					{description}
					{description && !isConfiguring && keyHelp ? <> {keyHelp}</> : null}
				</>
			}
			actions={
				<>
					{isConfiguring ? null : (
						<Button size="sm" onClick={() => onStartConfigure(provider.id)}>
							{t("common:actions.configure")}
						</Button>
					)}
					{provider.available ? (
						<VoiceTestButton
							type={type}
							testing={testing}
							disabled={tests.testing !== null && !testing}
							onTest={onTest}
						/>
					) : null}
				</>
			}
		>
			<VoiceTestOutcome type={type} testing={testing} result={result} />
			{isConfiguring ? (
				<form data-opened onSubmit={onSaveKey} className={`flex flex-col gap-4 ${testing || result ? "mt-4" : ""}`}>
					<TextField
						focusOnMount
						type="password"
						mono
						label={t("onboarding:voice.apiKeyLabel")}
						value={apiKey}
						onInput={setApiKey}
						placeholder={provider.keyPlaceholder || t("onboarding:voice.apiKeyPlaceholder")}
						hint={keyHelp}
					/>
					{supportsBaseUrl ? (
						<TextField
							mono
							label={t("onboarding:voice.baseUrl")}
							hint={t("onboarding:voice.baseUrlHint")}
							data-field="baseUrl"
							value={baseUrl}
							onInput={setBaseUrl}
							placeholder="http://localhost:8000/v1"
						/>
					) : null}
					{voiceProviderHint(provider.id) ? (
						<p className="text-small text-ink-muted">{voiceProviderHint(provider.id)}</p>
					) : null}
					{error ? <ErrorPanel message={error} /> : null}
					<Actions>
						<Button size="sm" onClick={onCancelConfigure}>
							{t("common:actions.cancel")}
						</Button>
						<Button type="submit" variant="primary" size="sm" busy={saving}>
							{saving ? t("common:actions.saving") : t("common:actions.save")}
						</Button>
					</Actions>
				</form>
			) : null}
		</ListRow>
	);
}

// ── VoiceStep ───────────────────────────────────────────────

export function VoiceStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }): VNode {
	const [loading, setLoading] = useState(true);
	const [allProviders, setAllProviders] = useState<VoiceProviders>({ tts: [], stt: [] });
	const [configuring, setConfiguring] = useState<string | null>(null);
	const [apiKey, setApiKey] = useState("");
	const [baseUrl, setBaseUrl] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const tests = useVoiceTests("onboarding");
	const [enableSaving, setEnableSaving] = useState(false);

	/** False when the server has no voice, or did not answer. */
	function fetchProviders(): Promise<boolean> {
		return fetchVoiceProviders<VoiceProviders>().then((res) => {
			if (res.ok) setAllProviders(res.payload || { tts: [], stt: [] });
			return res.ok;
		});
	}

	useEffect(() => {
		let cancelled = false;
		ensureWsConnected();
		fetchProviders().then((hasVoice) => {
			if (cancelled) return;
			if (hasVoice) setLoading(false);
			else onNext();
		});
		return () => {
			cancelled = true;
		};
	}, []);

	// Cloud providers only (filter out local for onboarding)
	const cloudStt = allProviders.stt.filter((p) => p.category === "cloud");
	const cloudTts = allProviders.tts.filter((p) => p.category === "cloud");

	// Auto-detected: available via LLM provider key, not yet enabled.
	const autoDetected = [...allProviders.stt, ...allProviders.tts].filter(
		(p) => p.available && p.keySource === "llm_provider" && !p.enabled && p.category === "cloud",
	);
	const hasAutoDetected = autoDetected.length > 0;

	/** A service is in both lists under two names, with one key. */
	function inBothLists(id: string): Array<{ type: VoiceDirection; provider: VoiceProviderData }> {
		return (["stt", "tts"] as const).flatMap((type) => {
			const find = (name: string) => allProviders[type].find((candidate) => candidate.id === name);
			const provider = find(id) ?? find(VOICE_COUNTERPART_IDS[id]);
			return provider ? [{ type, provider }] : [];
		});
	}

	function turnOn(provider: VoiceProviderData, type: VoiceDirection): Promise<RpcResponse> {
		return toggleVoiceProvider(provider.id, true, type) as Promise<RpcResponse>;
	}

	async function enableAutoDetected(): Promise<void> {
		setEnableSaving(true);
		setError(null);
		const answers = await Promise.all(
			(["stt", "tts"] as const).flatMap((type) => {
				const first = allProviders[type].find(({ available, keySource, enabled }) => {
					return available && keySource === "llm_provider" && !enabled;
				});
				return first ? [turnOn(first, type)] : [];
			}),
		);
		setEnableSaving(false);
		const refused = answers.find((answer) => !answer.ok);
		if (refused) setError(reasonOf(refused.error, t("common:errors.voiceProviderFailed")));
		else void fetchProviders();
	}

	/** Why a provider that is to be tested cannot be turned on. The other half of its service comes with it. */
	async function enableBeforeTest({ id }: VoiceProviderData, type: VoiceDirection): Promise<string | null> {
		const halves = inBothLists(id).filter(({ provider }) => provider.available && !provider.enabled);
		const answers = await Promise.all(halves.map((half) => turnOn(half.provider, half.type)));
		void fetchProviders();
		const { ok, error: refusal } = answers[halves.findIndex((half) => half.type === type)];
		return ok ? null : reasonOf(refusal, t("common:errors.enableProviderFailed"));
	}

	function onStartConfigure(providerId: string): void {
		const provider = [...allProviders.stt, ...allProviders.tts].find((candidate) => candidate.id === providerId);
		setConfiguring(providerId);
		setApiKey("");
		setBaseUrl(provider?.settings?.baseUrl || "");
		setError(null);
	}

	function onCancelConfigure(): void {
		setConfiguring(null);
		setApiKey("");
		setBaseUrl("");
		setError(null);
	}

	function onSaveKey(e: Event): void {
		e.preventDefault();
		if (saving) return;
		const provider = [...allProviders.stt, ...allProviders.tts].find((candidate) => candidate.id === configuring);
		const trimmedApiKey = apiKey.trim();
		const trimmedBaseUrl = baseUrl.trim();
		const hadBaseUrl = typeof provider?.settings?.baseUrl === "string" && provider.settings.baseUrl.trim().length > 0;
		const shouldSaveBaseUrl = provider?.capabilities?.baseUrl === true && (trimmedBaseUrl.length > 0 || hadBaseUrl);
		if (!(trimmedApiKey || shouldSaveBaseUrl)) {
			setError(t("onboarding:voice.keyOrBaseUrlRequired"));
			return;
		}
		setError(null);
		setSaving(true);
		const providerId = configuring as string;
		const req = trimmedApiKey
			? saveVoiceKey(providerId, trimmedApiKey, {
					baseUrl: shouldSaveBaseUrl ? trimmedBaseUrl : undefined,
				})
			: saveVoiceSettings(providerId, shouldSaveBaseUrl ? { baseUrl: trimmedBaseUrl } : undefined);
		(req as Promise<RpcResponse>).then(async (res) => {
			if (res?.ok) {
				await Promise.all(inBothLists(providerId).map((half) => turnOn(half.provider, half.type)));
				setSaving(false);
				setConfiguring(null);
				setApiKey("");
				setBaseUrl("");
				fetchProviders();
			} else {
				setSaving(false);
				setError(reasonOf(res?.error, t("common:errors.saveFailed")));
			}
		});
	}

	// ── Render ────────────────────────────────────────────────

	if (loading) return <Loading block label={t("onboarding:voice.checkingProviders")} />;

	function rows(title: string, type: VoiceDirection, providers: VoiceProviderData[]): VNode | null {
		if (providers.length === 0) return null;
		return (
			<Section title={title}>
				<List label={title}>
					{providers.map((prov) => (
						<OnboardingVoiceRow
							key={prov.id}
							provider={prov}
							type={type}
							configuring={configuring}
							apiKey={apiKey}
							setApiKey={setApiKey}
							baseUrl={baseUrl}
							setBaseUrl={setBaseUrl}
							saving={saving}
							error={configuring === prov.id ? error : null}
							onSaveKey={onSaveKey}
							onStartConfigure={onStartConfigure}
							onCancelConfigure={onCancelConfigure}
							tests={tests}
							onTest={() => {
								setError(null);
								tests.run(prov.id, type, prov.enabled ? undefined : () => enableBeforeTest(prov, type));
							}}
						/>
					))}
				</List>
			</Section>
		);
	}

	return (
		<Step title={t("onboarding:voice.title")} description={t("onboarding:voice.description")}>
			{hasAutoDetected ? (
				<Notice
					tone="neutral"
					title={t("onboarding:voice.autoDetected")}
					actions={
						<Button size="sm" busy={enableSaving} onClick={enableAutoDetected}>
							{enableSaving ? t("onboarding:voice.enabling") : t("onboarding:voice.enableVoice")}
						</Button>
					}
				>
					<span className="flex flex-wrap gap-2">
						{autoDetected.map((p) => (
							<Badge key={p.id} tone="ok">
								{p.name}
							</Badge>
						))}
					</span>
				</Notice>
			) : null}

			{rows(t("onboarding:voice.speechToText"), "stt", cloudStt)}
			{rows(t("onboarding:voice.textToSpeech"), "tts", cloudTts)}

			{error && !configuring ? <ErrorPanel message={error} /> : null}
			<StepActions onBack={onBack}>
				<Button
					variant={configuring ? "neutral" : "primary"}
					size="lg"
					disabledReason={configuring && apiKey.trim() ? t("onboarding:unsavedKey") : undefined}
					onClick={onNext}
				>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
