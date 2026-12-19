// ── Dialog of a voice provider ───────────────────────────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { ActionCards } from "../../components/ui/ChoiceCards";
import { Dialog } from "../../components/ui/Dialog";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { type Suggestion, TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import { voiceProviderDescription, voiceProviderHint } from "../../voice-provider-text";
import { saveVoiceKey, saveVoiceSettings } from "../../voice-utils";
import type { RpcResponse } from "./_shared";
import { LocalProviderSetup } from "./voice/LocalProviderSetup";
import type { VoiceProviderData, VoxtralRequirements } from "./voice/types";

// ── Shared signals ──────────────────────────────────────────

export const voiceShowAddModal = signal(false);
export const voiceSelectedProvider = signal<string | null>(null);
export const voiceSelectedProviderData = signal<VoiceProviderData | null>(null);

// ── What is typed ────────────────────────────────────────────

interface VoiceProviderFields {
	apiKey: string;
	baseUrl: string;
	voice: string;
	model: string;
	realtimeModel: string;
	languageCode: string;
}

const EMPTY_FIELDS: VoiceProviderFields = {
	apiKey: "",
	baseUrl: "",
	voice: "",
	model: "",
	realtimeModel: "",
	languageCode: "",
};

interface ProviderSupport {
	voice: boolean;
	baseUrl: boolean;
	model: boolean;
	languageCode: boolean;
	modelChoices: string[];
	realtimeModelChoices: string[];
}

function supportOf(provider: VoiceProviderData): ProviderSupport {
	const { id, type, capabilities } = provider;
	const speaks = type === "tts";
	return {
		voice: speaks,
		baseUrl: capabilities?.baseUrl === true,
		model: speaks || capabilities?.customModel === true,
		languageCode: speaks && (id === "google" || id === "google-tts"),
		modelChoices: capabilities?.modelChoices || [],
		realtimeModelChoices: capabilities?.realtimeModelChoices || [],
	};
}

interface VoiceSettingsChange {
	baseUrl?: string;
	voice?: string;
	model?: string;
	realtimeModel?: string;
	languageCode?: string;
}

/** A setting that was stored can be emptied; one that never was is left out. */
function changedSettings(provider: VoiceProviderData, fields: VoiceProviderFields): VoiceSettingsChange {
	const support = supportOf(provider);
	const stored = provider.settings;
	const clearable = (supported: boolean, typed: string, before: unknown): string | undefined =>
		supported && (typed.trim() || (typeof before === "string" && before.trim())) ? typed.trim() : undefined;
	return {
		baseUrl: clearable(support.baseUrl, fields.baseUrl, stored?.baseUrl),
		voice: support.voice ? fields.voice.trim() || undefined : undefined,
		model: clearable(support.model, fields.model, stored?.model),
		realtimeModel: clearable(support.realtimeModelChoices.length > 0, fields.realtimeModel, stored?.realtimeModel),
		languageCode: support.voice ? fields.languageCode.trim() || undefined : undefined,
	};
}

// ── Voices and models of an ElevenLabs account ───────────────

interface ElevenlabsCatalog {
	voices: { id: string; name: string }[];
	models: { id: string; name: string }[];
	warning: string | null;
	loading: boolean;
}

const EMPTY_CATALOG: ElevenlabsCatalog = { voices: [], models: [], warning: null, loading: false };

function useElevenlabsCatalog(providerId: string | null): ElevenlabsCatalog {
	const [catalog, setCatalog] = useState(EMPTY_CATALOG);
	const wanted = providerId === "elevenlabs" || providerId === "elevenlabs-stt";

	useEffect(() => {
		setCatalog({ ...EMPTY_CATALOG, loading: wanted });
		if (!wanted) return;
		sendRpc("voice.elevenlabs.catalog", {})
			.then((res: RpcResponse) => {
				const payload = res?.ok
					? (res.payload as Partial<Pick<ElevenlabsCatalog, "voices" | "models">> & { warning?: string })
					: undefined;
				setCatalog({
					voices: payload?.voices || [],
					models: payload?.models || [],
					warning: payload?.warning === "no_api_key" ? t("settings:voiceProviders.elevenlabsNoKey") : null,
					loading: false,
				});
			})
			.catch(() => setCatalog({ ...EMPTY_CATALOG, warning: t("settings:voice.failedToFetchVoices") }));
	}, [providerId, wanted]);

	return catalog;
}

function named(entries: { id: string; name: string }[]): Suggestion[] {
	return entries.map(({ id, name }) => ({ value: id, label: name }));
}

// ── AddVoiceProviderModal ───────────────────────────────────

interface AddVoiceProviderModalProps {
	unconfiguredProviders: VoiceProviderData[];
	voxtralReqs: VoxtralRequirements | null;
	/** Reads the providers again; the dialog closes once they are there. */
	onSaved: () => Promise<void>;
}

export function AddVoiceProviderModal({
	unconfiguredProviders,
	voxtralReqs,
	onSaved,
}: AddVoiceProviderModalProps): VNode {
	const [fields, setFields] = useState(EMPTY_FIELDS);
	const [savingId, setSavingId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const selectedId = voiceSelectedProvider.value;
	const provider = selectedId
		? unconfiguredProviders.find((candidate) => candidate.id === selectedId) || voiceSelectedProviderData.value
		: null;
	const catalog = useElevenlabsCatalog(selectedId);

	function select(chosen: VoiceProviderData | null): void {
		voiceSelectedProvider.value = chosen?.id ?? null;
		voiceSelectedProviderData.value = chosen;
		setFields(EMPTY_FIELDS);
		setError(null);
	}

	function onClose(): void {
		voiceShowAddModal.value = false;
		select(null);
	}

	async function onSave(target: VoiceProviderData): Promise<void> {
		const apiKey = fields.apiKey.trim();
		const settings = changedSettings(target, fields);
		if (!apiKey && Object.values(settings).every((value) => value === undefined)) {
			setError(t("settings:voiceModals.provideSetting"));
			return;
		}
		setError(null);
		setSavingId(target.id);
		// Meanwhile the dialog can be closed, and opened again on another provider.
		const isStillOpen = (): boolean => voiceSelectedProvider.value === target.id;
		const fail = (message: string): void => {
			if (isStillOpen()) setError(message);
			else showToast(message, "error");
		};
		try {
			const res = (await (apiKey
				? saveVoiceKey(target.id, apiKey, settings)
				: saveVoiceSettings(target.id, settings))) as RpcResponse;
			if (!res?.ok) {
				fail((res?.error as { message?: string })?.message || t("settings:voice.failedToSaveKey"));
				return;
			}
			await onSaved();
			if (isStillOpen()) onClose();
		} catch (err) {
			fail((err as Error).message);
		} finally {
			setSavingId((current) => (current === target.id ? null : current));
		}
	}

	// Before the fields can take input: a later run would erase what was typed.
	useLayoutEffect(() => {
		const settings = voiceSelectedProviderData.value?.settings;
		if (!settings) return;
		setFields((current) => ({
			...current,
			baseUrl: settings.baseUrl || "",
			voice: settings.voiceId || settings.voice || "",
			model: settings.model || "",
			realtimeModel: settings.realtimeModel || "",
			languageCode: settings.languageCode || "",
		}));
	}, [selectedId, voiceSelectedProviderData.value]);

	const open = voiceShowAddModal.value;
	const saving = !!selectedId && savingId === selectedId;
	const back = <Button onClick={() => select(null)}>{t("common:actions.back")}</Button>;

	if (provider?.category === "cloud") {
		return (
			<Dialog
				open={open}
				onClose={onClose}
				onSubmit={() => void onSave(provider)}
				title={t("settings:voice.addProvider", { name: provider.name })}
				subtitle={voiceProviderDescription(provider.id)}
				footer={
					<>
						{back}
						<Button type="submit" variant="primary" busy={saving}>
							{saving ? t("common:actions.saving") : t("common:actions.save")}
						</Button>
					</>
				}
			>
				<CloudProviderFields
					provider={provider}
					fields={fields}
					catalog={catalog}
					error={error}
					onInput={(changes) => setFields((current) => ({ ...current, ...changes }))}
				/>
			</Dialog>
		);
	}

	if (provider?.category === "local") {
		return (
			<Dialog
				open={open}
				onClose={onClose}
				title={t("settings:voice.addProvider", { name: provider.name })}
				subtitle={voiceProviderDescription(provider.id)}
				footer={back}
			>
				<div className="flex flex-col gap-6">
					<LocalProviderSetup providerId={provider.id} voxtralReqs={voxtralReqs} />
				</div>
			</Dialog>
		);
	}

	return (
		<Dialog open={open} onClose={onClose} title={t("settings:voice.addVoiceProvider")}>
			<ProviderChoice providers={unconfiguredProviders} onSelect={select} />
		</Dialog>
	);
}

// ── Fields of a cloud provider ───────────────────────────────

interface CloudProviderFieldsProps {
	provider: VoiceProviderData;
	fields: VoiceProviderFields;
	catalog: ElevenlabsCatalog;
	error: string | null;
	onInput: (changes: Partial<VoiceProviderFields>) => void;
}

function CloudProviderFields({ provider, fields, catalog, error, onInput }: CloudProviderFieldsProps): VNode {
	const support = supportOf(provider);
	const hint = voiceProviderHint(provider.id);
	return (
		<div className="flex min-w-0 flex-col gap-4">
			<TextField
				type="password"
				label={t("settings:voice.apiKeyLabel")}
				hint={<ApiKeyHint provider={provider} />}
				mono
				placeholder={provider.keyPlaceholder}
				value={fields.apiKey}
				onInput={(apiKey) => onInput({ apiKey })}
			/>
			{support.baseUrl ? (
				<TextField
					data-field="baseUrl"
					label={t("settings:voiceModals.baseUrl")}
					hint={t("settings:voiceModals.baseUrlHint")}
					mono
					placeholder="http://localhost:8000/v1"
					value={fields.baseUrl}
					onInput={(baseUrl) => onInput({ baseUrl })}
				/>
			) : null}
			{support.voice ? (
				<VoiceField catalog={catalog} value={fields.voice} onInput={(voice) => onInput({ voice })} />
			) : null}
			{support.model ? (
				<TextField
					label={t("settings:voice.modelFieldLabel")}
					hint={t("settings:voice.optional")}
					placeholder={catalog.models.length > 0 ? t("settings:voice.pickModel") : support.modelChoices[0]}
					suggestions={catalog.models.length > 0 ? named(catalog.models) : support.modelChoices}
					value={fields.model}
					onInput={(model) => onInput({ model })}
				/>
			) : null}
			{support.realtimeModelChoices.length > 0 ? (
				<TextField
					id="voice-realtime-model"
					label={t("settings:voiceModals.realtimeModel")}
					placeholder={t("settings:voiceModals.defaultChoice", { value: support.realtimeModelChoices[0] })}
					suggestions={support.realtimeModelChoices}
					value={fields.realtimeModel}
					onInput={(realtimeModel) => onInput({ realtimeModel })}
				/>
			) : null}
			{support.languageCode ? (
				<TextField
					label={t("settings:voice.languageCode")}
					hint={t("settings:voice.optional")}
					placeholder={t("settings:voice.languageCodePlaceholder")}
					value={fields.languageCode}
					onInput={(languageCode) => onInput({ languageCode })}
				/>
			) : null}
			{hint ? <Notice>{hint}</Notice> : null}
			{error ? <FormMessage error={error} /> : null}
		</div>
	);
}

interface VoiceFieldProps {
	catalog: ElevenlabsCatalog;
	value: string;
	onInput: (voice: string) => void;
}

function VoiceField({ catalog, value, onInput }: VoiceFieldProps): VNode {
	return (
		<TextField
			label={t("settings:voice.title")}
			hint={catalog.loading ? t("settings:voice.loadingVoices") : catalog.warning || t("settings:voice.voiceHint")}
			placeholder={catalog.voices.length > 0 ? t("settings:voice.pickVoice") : undefined}
			suggestions={named(catalog.voices)}
			value={value}
			onInput={onInput}
		/>
	);
}

function ApiKeyHint({ provider }: { provider: VoiceProviderData }): VNode {
	const { keySource, keyUrl, keyUrlLabel } = provider;
	return (
		<>
			{keySource ? <div>{t("settings:voice.keepExistingKey")}</div> : null}
			{keyUrl ? (
				<RichText
					text={t("settings:voiceModals.getKeyAt", { label: keyUrlLabel })}
					tags={{
						link: (children, key) => (
							<ExternalLink key={key} href={keyUrl}>
								{children}
							</ExternalLink>
						),
					}}
				/>
			) : null}
		</>
	);
}

// ── Choice of a provider ─────────────────────────────────────

interface ProviderChoiceProps {
	providers: VoiceProviderData[];
	onSelect: (provider: VoiceProviderData) => void;
}

function ProviderChoice({ providers, onSelect }: ProviderChoiceProps): VNode {
	if (providers.length === 0) return <EmptyState compact title={t("settings:voice.allProvidersConfigured")} />;
	const groups = [
		{
			title: t("settings:voice.sttCloud"),
			providers: providers.filter(({ type, category }) => type === "stt" && category === "cloud"),
		},
		{
			title: t("settings:voice.sttLocal"),
			providers: providers.filter(({ type, category }) => type === "stt" && category === "local"),
		},
		{ title: t("settings:voice.ttsCategory"), providers: providers.filter(({ type }) => type === "tts") },
	].filter((group) => group.providers.length > 0);
	return (
		<div className="flex flex-col gap-6">
			{groups.map((group) => (
				<Section key={group.title} title={group.title}>
					<ActionCards
						label={group.title}
						layout="list"
						options={group.providers.map(({ id, name }) => ({
							value: id,
							title: name,
							meta: voiceProviderDescription(id),
						}))}
						onSelect={(id) => {
							const chosen = group.providers.find((provider) => provider.id === id);
							if (chosen) onSelect(chosen);
						}}
					/>
				</Section>
			))}
		</div>
	);
}
