// ── Memory section ────────────────────────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { Disclosure } from "../../components/ui/Disclosure";
import { Field } from "../../components/ui/Field";
import { Input } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { Loading } from "../../components/ui/States";
import { formatBytes, formatNumber, formatPercent } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { connected } from "../../signals";
import { type RpcResponse, refusalText } from "./_shared";
import { CompactionSettings } from "./CompactionSettings";
import { MemoryEngineTable } from "./memory-settings/MemoryEngineTable";
import { QmdStatusNotice } from "./memory-settings/QmdStatusNotice";
import { SettingsSectionPage } from "./SettingsSectionPage";

interface MemoryStatus {
	/** False when the memory does not run; `error` then says why. */
	available?: boolean;
	error?: string;
	total_files?: number;
	total_chunks?: number;
	embedding_model?: string;
	has_embeddings?: boolean;
	db_size?: number;
	backend_type?: string;
	hnsw_percent?: number | null;
}

/** A command option cut after its dashes reads as another one. */
const UNBROKEN_CODE = {
	code: (children: ComponentChildren, key: number): VNode => (
		<code key={key} className="whitespace-nowrap">
			{children}
		</code>
	),
};

/** What the page edits, with the names the server uses. */
interface MemorySettings {
	style: string;
	agent_write_mode: string;
	user_profile_write_mode: string;
	backend: string;
	provider: string;
	citations: string;
	llm_reranking: boolean;
	search_merge_strategy: string;
	session_export: string;
	prompt_memory_mode: string;
	enable_prefetch: boolean;
	prefetch_limit: number;
	auto_extract_interval: number;
	enable_session_summary: boolean;
	enable_self_improvement: boolean;
}

interface MemoryConfig extends Partial<MemorySettings> {
	qmd_feature_enabled?: boolean;
	zvec_feature_enabled?: boolean;
}

interface QmdStatus {
	available?: boolean;
	version?: string;
}

const DEFAULT_SETTINGS: MemorySettings = {
	style: "hybrid",
	agent_write_mode: "hybrid",
	user_profile_write_mode: "explicit-and-auto",
	backend: "builtin",
	provider: "auto",
	citations: "auto",
	llm_reranking: false,
	search_merge_strategy: "rrf",
	session_export: "on-new-or-reset",
	prompt_memory_mode: "live-reload",
	enable_prefetch: true,
	prefetch_limit: 3,
	auto_extract_interval: 5,
	enable_session_summary: true,
	enable_self_improvement: true,
};

function settingsOf(config: MemoryConfig): MemorySettings {
	const saved = Object.keys(DEFAULT_SETTINGS).flatMap((key) => {
		const value = config[key as keyof MemorySettings];
		return value === undefined || value === null || value === "" ? [] : [[key, value]];
	});
	return { ...DEFAULT_SETTINGS, ...Object.fromEntries(saved) };
}

type ChangeSettings = (changes: Partial<MemorySettings>) => void;

interface SettingsGroupProps {
	settings: MemorySettings;
	change: ChangeSettings;
}

export function MemorySection(): VNode {
	const [status, setStatus] = useState<MemoryStatus | null>(null);
	const [config, setConfig] = useState<MemoryConfig | null>(null);
	const [qmdStatus, setQmdStatus] = useState<QmdStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [settings, setSettings] = useState(DEFAULT_SETTINGS);
	const save = useSaveState();
	const change: ChangeSettings = (changes) => setSettings((current) => ({ ...current, ...changes }));

	function load(): void {
		setLoading(true);
		Promise.all([sendRpc("memory.status", {}), sendRpc("memory.config.get", {}), sendRpc("memory.qmd.status", {})])
			.then(([statusRes, configRes, qmdRes]: [RpcResponse, RpcResponse, RpcResponse]) => {
				if (statusRes?.ok) setStatus(statusRes.payload as MemoryStatus);
				if (configRes?.ok) {
					const loaded = configRes.payload as MemoryConfig;
					setConfig(loaded);
					setSettings(settingsOf(loaded));
				}
				if (qmdRes?.ok) setQmdStatus(qmdRes.payload as QmdStatus);
			})
			.catch(() => undefined)
			.finally(() => setLoading(false));
	}

	// Once loaded, a new connection must not undo what is being edited.
	useEffect(() => {
		if (connected.value && !config) load();
	}, [connected.value]);

	function onSave(e: Event): void {
		e.preventDefault();
		save.setError(null);
		save.setSaving(true);
		sendRpc("memory.config.update", { ...settings }).then((res: RpcResponse) => {
			save.setSaving(false);
			if (res?.ok) {
				setConfig(res.payload as MemoryConfig);
				save.flashSaved();
			} else {
				save.setError(refusalText(res, t("common:errors.saveFailed")));
			}
		});
	}

	function renderBody(): VNode {
		if (loading) return <Loading block />;
		// Saving the defaults in place of settings that were not read would erase them.
		if (!config) {
			return (
				<Notice
					tone="error"
					actions={
						<Button size="sm" onClick={load}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{t("settings:memory.loadFailed")}
				</Notice>
			);
		}
		return (
			<>
				{status ? <MemoryStatusCard status={status} /> : null}
				<form className="flex flex-col gap-6" onSubmit={onSave}>
					<SelectField
						label={t("settings:memory.styleTitle")}
						hint={<RichText text={t("settings:memory.styleHint")} />}
						value={settings.style}
						onChange={(style) => change({ style })}
						options={[
							{ value: "hybrid", label: t("settings:memory.styleHybrid") },
							{ value: "prompt-only", label: t("settings:memory.stylePromptOnly") },
							{ value: "search-only", label: t("settings:memory.styleSearchOnly") },
							{ value: "off", label: t("settings:memory.off") },
						]}
					/>
					<EngineSettings settings={settings} change={change} config={config} qmdStatus={qmdStatus} />
					<PromptAndWriteSettings settings={settings} change={change} />
					<SearchSettings settings={settings} change={change} />
					<SelfImprovementSettings settings={settings} change={change} />
					<Actions>
						<SaveButton type="submit" saving={save.saving} saved={save.saved} label={t("settings:memory.save")} />
						<FormMessage error={save.error} />
					</Actions>
				</form>
				<CompactionSettings />
			</>
		);
	}

	return (
		<SettingsSectionPage title={t("settings:memory.title")} subtitle={t("settings:memory.description")}>
			{renderBody()}
		</SettingsSectionPage>
	);
}

// ── Status ───────────────────────────────────────────────────

/** The engine with the name of its choice below. The built-in one calls itself after its database. */
function engineName(type: string | undefined): string {
	if (type === "zvec") return t("settings:memory.zvec");
	if (type === "qmd") return t("settings:memory.qmd");
	return !type || type === "sqlite" || type === "builtin" ? t("settings:memory.builtInSqlite") : type;
}

function MemoryStatusCard({ status }: { status: MemoryStatus }): VNode {
	const { hnsw_percent: hnswPercent } = status;
	const searchesByMeaning = status.has_embeddings !== false && !!status.embedding_model;
	if (status.available === false) {
		return (
			<Notice tone="warn" title={t("settings:memory.notRunning")} details={status.error}>
				{t("settings:memory.notRunningHint")}
			</Notice>
		);
	}
	return (
		<Card title={t("settings:memory.statusHeading")}>
			<KeyValue
				items={[
					{ label: t("settings:memory.backendHeading"), value: <Badge>{engineName(status.backend_type)}</Badge> },
					...(hnswPercent == null ? [] : [{ label: "HNSW", value: formatPercent(hnswPercent / 100, 1) }]),
					{ label: t("settings:memory.files"), value: formatNumber(status.total_files || 0) },
					{ label: t("settings:memory.chunks"), value: formatNumber(status.total_chunks || 0) },
					{
						label: t("settings:memory.model"),
						value: searchesByMeaning ? status.embedding_model : t("settings:memory.noEmbeddings"),
						mono: searchesByMeaning,
					},
					{ label: t("settings:memory.dbSize"), value: formatBytes(status.db_size ?? 0) },
				]}
			/>
		</Card>
	);
}

// ── Engine ───────────────────────────────────────────────────

interface EngineSettingsProps extends SettingsGroupProps {
	config: MemoryConfig | null;
	qmdStatus: QmdStatus | null;
}

/** Who an engine is for, then why it cannot be picked. */
function engineMeta(audienceKey: string, missingKey: string | null): ComponentChildren {
	return (
		<>
			{t(audienceKey)}
			{missingKey ? (
				<>
					{" "}
					<RichText text={t(missingKey)} tags={UNBROKEN_CODE} />
				</>
			) : null}
		</>
	);
}

function EngineSettings({ settings, change, config, qmdStatus }: EngineSettingsProps): VNode {
	const hasQmd = config?.qmd_feature_enabled !== false;
	const hasZvec = config?.zvec_feature_enabled !== false;
	return (
		<Section title={t("settings:memory.backendHeading")}>
			<ChoiceCards
				label={t("settings:memory.backendHeading")}
				layout="list"
				value={settings.backend}
				onChange={(backend) => change({ backend })}
				options={[
					{
						value: "builtin",
						title: t("settings:memory.builtIn"),
						meta: t("settings:memory.builtInMeta"),
						badges: <Badge tone="ok">{t("settings:memory.recommendedBadge")}</Badge>,
					},
					{
						value: "zvec",
						title: t("settings:memory.zvec"),
						disabled: !hasZvec,
						meta: engineMeta("settings:memory.zvecMeta", hasZvec ? null : "settings:memory.zvecRebuild"),
						badges: <Badge>{t("settings:memory.experimentalBadge")}</Badge>,
					},
					{
						value: "qmd",
						title: t("settings:memory.qmd"),
						disabled: !hasQmd,
						meta: engineMeta("settings:memory.qmdMeta", hasQmd ? null : "settings:memory.qmdRebuild"),
					},
				]}
			/>
			{settings.backend === "qmd" ? (
				<QmdStatusNotice available={qmdStatus?.available === true} version={qmdStatus?.version} />
			) : null}
			<Disclosure label={t("settings:memory.compareEngines")}>
				<MemoryEngineTable />
			</Disclosure>
		</Section>
	);
}

// ── Prompt and writes ────────────────────────────────────────

function PromptAndWriteSettings({ settings, change }: SettingsGroupProps): VNode {
	const promptMemoryOff = settings.style === "search-only" || settings.style === "off";
	return (
		<Section title={t("settings:memory.promptAndWrites")}>
			<SelectField
				label={t("settings:memory.promptModeTitle")}
				hint={
					<>
						<RichText text={t("settings:memory.promptModeHint")} />
						{promptMemoryOff ? <div>{t("settings:memory.promptModeDisabled")}</div> : null}
					</>
				}
				value={settings.prompt_memory_mode}
				disabled={promptMemoryOff}
				onChange={(prompt_memory_mode) => change({ prompt_memory_mode })}
				options={[
					{ value: "live-reload", label: t("settings:memory.liveReload") },
					{ value: "frozen-at-session-start", label: t("settings:memory.frozen") },
				]}
			/>
			<SelectField
				label={t("settings:memory.writesTitle")}
				hint={<RichText text={t("settings:memory.writesHint")} />}
				value={settings.agent_write_mode}
				onChange={(agent_write_mode) => change({ agent_write_mode })}
				options={[
					{ value: "hybrid", label: t("settings:memory.writesHybrid") },
					{ value: "prompt-only", label: t("settings:memory.writesPromptOnly") },
					{ value: "search-only", label: t("settings:memory.writesSearchOnly") },
					{ value: "off", label: t("settings:memory.off") },
				]}
			/>
			<SelectField
				label={t("settings:memory.userWritesTitle")}
				hint={<RichText text={t("settings:memory.userWritesHint")} />}
				value={settings.user_profile_write_mode}
				onChange={(user_profile_write_mode) => change({ user_profile_write_mode })}
				options={[
					{ value: "explicit-and-auto", label: t("settings:memory.userWritesAuto") },
					{ value: "explicit-only", label: t("settings:memory.userWritesExplicit") },
					{ value: "off", label: t("settings:memory.userWritesOff") },
				]}
			/>
			<SelectField
				label={t("settings:memory.sessionExport")}
				hint={t("settings:memory.sessionExportHint")}
				value={settings.session_export}
				onChange={(session_export) => change({ session_export })}
				options={[
					{ value: "on-new-or-reset", label: t("settings:memory.onSessionChange") },
					{ value: "off", label: t("settings:memory.off") },
				]}
			/>
		</Section>
	);
}

// ── Search ───────────────────────────────────────────────────

function SearchSettings({ settings, change }: SettingsGroupProps): VNode {
	return (
		<Section title={t("settings:memory.searchHeading")}>
			<SelectField
				label={t("settings:memory.embeddingTitle")}
				hint={
					<>
						{t("settings:memory.embeddingHint")}
						{settings.backend === "qmd" ? <div>{t("settings:memory.embeddingKept")}</div> : null}
					</>
				}
				value={settings.provider}
				disabled={settings.backend === "qmd"}
				onChange={(provider) => change({ provider })}
				options={[
					{ value: "auto", label: t("settings:memory.embeddingAuto") },
					{ value: "local", label: t("settings:memory.localGguf") },
					{ value: "ollama", label: "Ollama" },
					{ value: "openai", label: "OpenAI" },
					{ value: "custom", label: t("settings:memory.customOpenai") },
				]}
			/>
			<SelectField
				label={t("settings:memory.citations")}
				hint={t("settings:memory.citationsDescription")}
				value={settings.citations}
				onChange={(citations) => change({ citations })}
				options={[
					{ value: "auto", label: t("settings:memory.citationsAuto") },
					{ value: "on", label: t("settings:memory.citationsAlways") },
					{ value: "off", label: t("settings:memory.citationsNever") },
				]}
			/>
			<SelectField
				label={t("settings:memory.mergeTitle")}
				hint={t("settings:memory.mergeHint")}
				value={settings.search_merge_strategy}
				onChange={(search_merge_strategy) => change({ search_merge_strategy })}
				options={[
					{ value: "rrf", label: t("settings:memory.mergeRrf") },
					{ value: "linear", label: t("settings:memory.mergeLinear") },
				]}
			/>
			<Checkbox
				label={t("settings:memory.llmReranking")}
				hint={t("settings:memory.llmRerankingDescription")}
				checked={settings.llm_reranking}
				onChange={(llm_reranking) => change({ llm_reranking })}
			/>
			<Disclosure label={t("settings:technicalDetails")}>
				<p className="text-body">
					<RichText text={t("settings:memory.searchDetails")} />
				</p>
			</Disclosure>
		</Section>
	);
}

// ── Self-improvement ─────────────────────────────────────────

interface CountFieldProps {
	label: string;
	value: number;
	max: number;
	/** Taken when what was typed is not a number. */
	fallback: number;
	onChange: (value: number) => void;
}

function CountField({ label, value, max, fallback, onChange }: CountFieldProps): VNode {
	return (
		<Field label={label} className="ml-7">
			<Input
				type="number"
				className="max-w-40"
				min={1}
				max={max}
				value={value}
				onChange={({ currentTarget: input }) => {
					const next = Number.parseInt(input.value, 10) || fallback;
					// The same number as before draws nothing again: what was typed would stay.
					input.value = String(next);
					onChange(next);
				}}
			/>
		</Field>
	);
}

function SelfImprovementSettings({ settings, change }: SettingsGroupProps): VNode {
	return (
		<Section title={t("settings:memory.selfImproveTitle")} hint={t("settings:memory.selfImproveHint")}>
			<Checkbox
				label={t("settings:memory.skillPrompting")}
				hint={t("settings:memory.skillPromptingHint")}
				checked={settings.enable_self_improvement}
				onChange={(enable_self_improvement) => change({ enable_self_improvement })}
			/>
			<Checkbox
				label={t("settings:memory.recall")}
				hint={t("settings:memory.recallHint")}
				checked={settings.enable_prefetch}
				onChange={(enable_prefetch) => change({ enable_prefetch })}
			/>
			{settings.enable_prefetch ? (
				<CountField
					label={t("settings:memory.recallMax")}
					max={10}
					fallback={3}
					value={settings.prefetch_limit}
					onChange={(prefetch_limit) => change({ prefetch_limit })}
				/>
			) : null}
			<Checkbox
				label={t("settings:memory.extraction")}
				hint={t("settings:memory.extractionHint")}
				checked={settings.auto_extract_interval > 0}
				onChange={(checked) => change({ auto_extract_interval: checked ? 5 : 0 })}
			/>
			{settings.auto_extract_interval > 0 ? (
				<CountField
					label={t("settings:memory.extractionInterval")}
					max={50}
					fallback={5}
					value={settings.auto_extract_interval}
					onChange={(auto_extract_interval) => change({ auto_extract_interval })}
				/>
			) : null}
			<Checkbox
				label={t("settings:memory.sessionSummary")}
				hint={t("settings:memory.sessionSummaryHint")}
				checked={settings.enable_session_summary}
				onChange={(enable_session_summary) => change({ enable_session_summary })}
			/>
		</Section>
	);
}
