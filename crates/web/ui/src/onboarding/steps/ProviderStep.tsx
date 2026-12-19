// ── Provider step (provider config, model selection) ─────────

import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { ActionCards, type Choice, ChoiceCards, MultiChoiceCards } from "../../components/ui/ChoiceCards";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Field } from "../../components/ui/Field";
import { Icon } from "../../components/ui/Icon";
import { SearchInput, TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatBytes, formatCompact } from "../../format";
import { modelVersionScore, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { takeLostFocus } from "../../next-focus";
import { providerApiKeyHelp } from "../../provider-key-help";
import { completeProviderOAuth, startProviderOAuth } from "../../provider-oauth";
import {
	humanizeProbeError,
	isModelServiceNotConfigured,
	providerBaseUrlError,
	saveProviderKey,
	testModel,
	validateProviderKey,
} from "../../provider-validation";
import { localizeProviderNames } from "../../providers/names";
import { serverText } from "../../server-text";
import { ErrorPanel, Step, StepActions } from "../shared";
import type {
	ExternalAgentInfo,
	KeyHelp,
	LocalModel,
	ModelSelectorRow,
	OAuthInfo,
	ProbeResult,
	ProviderInfo,
	RawModelRow,
	SysInfo,
	ValidationResult,
} from "../types";

// ── Constants ───────────────────────────────────────────────

const OPENAI_COMPATIBLE = [
	"openai",
	"mistral",
	"openrouter",
	"cerebras",
	"minimax",
	"moonshot",
	"venice",
	"nearai",
	"ollama",
];
const BYOM_PROVIDERS = ["venice"];
const RECOMMENDED_PROVIDERS = new Set([
	"anthropic",
	"openai",
	"gemini",
	"deepseek",
	"minimax",
	"zai",
	"ollama",
	"local-llm",
	"lmstudio",
]);

// ── Helper functions ────────────────────────────────────────

export function sortProviders(list: ProviderInfo[]): ProviderInfo[] {
	list.sort((a, b) => {
		const aOrder = Number.isFinite(a.uiOrder) ? (a.uiOrder as number) : Number.MAX_SAFE_INTEGER;
		const bOrder = Number.isFinite(b.uiOrder) ? (b.uiOrder as number) : Number.MAX_SAFE_INTEGER;
		if (aOrder !== bOrder) return aOrder - bOrder;
		return a.displayName.localeCompare(b.displayName);
	});
	return list;
}

function normalizeProviderToken(value: string | undefined): string {
	return String(value || "")
		.toLowerCase()
		.replace(/[^a-z0-9]/g, "");
}

function normalizeModelToken(value: string | undefined): string {
	return String(value || "")
		.trim()
		.toLowerCase();
}

function stripModelNamespace(modelId: string | undefined): string {
	if (!modelId || typeof modelId !== "string") return "";
	const sep = modelId.lastIndexOf("::");
	return sep >= 0 ? modelId.slice(sep + 2) : modelId;
}

export function resolveSavedModelSelection(
	savedModels: string[] | undefined,
	availableModels: ModelSelectorRow[],
): Set<string> {
	const selected = new Set<string>();
	if (!(savedModels?.length && savedModels.length > 0) || availableModels.length === 0) return selected;

	const exactIdLookup = new Map<string, string>();
	const rawIdLookup = new Map<string, string>();
	for (const mdl of availableModels) {
		const id = String(mdl?.id || "").trim();
		if (!id) continue;
		exactIdLookup.set(normalizeModelToken(id), id);
		const rawId = normalizeModelToken(stripModelNamespace(id));
		if (rawId && !rawIdLookup.has(rawId)) rawIdLookup.set(rawId, id);
	}

	for (const savedModel of savedModels) {
		const savedNorm = normalizeModelToken(savedModel);
		if (!savedNorm) continue;
		const exact = exactIdLookup.get(savedNorm);
		if (exact) {
			selected.add(exact);
			continue;
		}
		const raw = normalizeModelToken(stripModelNamespace(savedModel));
		const mapped = rawIdLookup.get(raw);
		if (mapped) selected.add(mapped);
	}
	return selected;
}

function modelBelongsToProvider(providerName: string, mdl: ModelSelectorRow): boolean {
	const needle = normalizeProviderToken(providerName);
	if (!needle) return false;
	const modelProvider = normalizeProviderToken(mdl?.provider);
	if (modelProvider?.includes(needle)) return true;
	const modelId = String(mdl?.id || "");
	const modelPrefix = normalizeProviderToken(modelId.split("::")[0]);
	return modelPrefix === needle;
}

function toModelSelectorRow(modelRow: RawModelRow): ModelSelectorRow {
	return {
		id: modelRow.id,
		displayName: modelRow.displayName || modelRow.id,
		provider: modelRow.provider,
		supportsTools: modelRow.supportsTools,
		createdAt: modelRow.createdAt || 0,
	};
}

function modelChoice(model: ModelSelectorRow, probe: string | ProbeResult | undefined): Choice<string> {
	const probeError = typeof probe === "object" ? probe.error || "" : "";
	return {
		value: model.id,
		title: model.displayName,
		meta: (
			<>
				<span className="font-code">{model.id}</span>
				{probeError ? <span className="block text-state-error">{probeError}</span> : null}
				{model.createdAt ? (
					<time className="block" data-epoch-ms={model.createdAt * 1000} data-format="year-month" />
				) : null}
			</>
		),
		badges:
			model.supportsTools || probe === "probing" || probeError ? (
				<>
					{model.supportsTools ? <Badge tone="info">{t("onboarding:provider.tools")}</Badge> : null}
					{probe === "probing" ? <Badge>{t("onboarding:provider.probing")}</Badge> : null}
					{probeError ? <Badge tone="warn">{t("onboarding:provider.unsupported")}</Badge> : null}
				</>
			) : null,
	};
}

/** The server writes the tier as "small (8GB)". */
function memoryTierText(tier: string): string {
	return serverText(`onboarding:provider.tiers.${tier.split(" ")[0]}`, tier);
}

function configureButtonId(providerName: string): string {
	return `onboarding-configure-${providerName}`;
}

// ── OnboardingProviderRow ───────────────────────────────────

interface OnboardingProviderRowProps {
	provider: ProviderInfo;
	configuring: string | null;
	phase: string;
	providerModels: ModelSelectorRow[];
	selectedModels: Set<string>;
	probeResults: Map<string, string | ProbeResult>;
	modelSearch: string;
	setModelSearch: (v: string) => void;
	oauthProvider: string | null;
	oauthInfo: OAuthInfo | null;
	oauthCallbackInput: string;
	setOauthCallbackInput: (v: string) => void;
	oauthSubmitting: boolean;
	localProvider: string | null;
	sysInfo: SysInfo | null;
	localModels: LocalModel[];
	selectedBackend: string | null;
	setSelectedBackend: (v: string) => void;
	apiKey: string;
	setApiKey: (v: string) => void;
	endpoint: string;
	setEndpoint: (v: string) => void;
	model: string;
	setModel: (v: string) => void;
	saving: boolean;
	savingModels: boolean;
	error: string | null;
	validationResult: ValidationResult | null;
	onStartConfigure: (name: string) => void;
	onCancelConfigure: () => void;
	onSaveKey: (e: Event) => void;
	onToggleModel: (id: string) => void;
	onSaveModels: () => void;
	onSubmitOAuthCallback: (name: string) => void;
	onCancelOAuth: () => void;
	onConfigureLocalModel: (mdl: LocalModel) => void;
	onCancelLocal: () => void;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: provider row renders inline config forms for api-key, oauth, and local flows
export function OnboardingProviderRow(props: OnboardingProviderRowProps): VNode {
	const {
		provider,
		configuring,
		phase,
		providerModels,
		selectedModels,
		probeResults,
		modelSearch,
		setModelSearch,
		oauthProvider,
		oauthInfo,
		oauthCallbackInput,
		setOauthCallbackInput,
		oauthSubmitting,
		localProvider,
		sysInfo,
		localModels,
		selectedBackend,
		setSelectedBackend,
		apiKey,
		setApiKey,
		endpoint,
		setEndpoint,
		model,
		setModel,
		saving,
		savingModels,
		error,
		validationResult,
		onStartConfigure,
		onCancelConfigure,
		onSaveKey,
		onToggleModel,
		onSaveModels,
		onSubmitOAuthCallback,
		onCancelOAuth,
		onConfigureLocalModel,
		onCancelLocal,
	} = props;

	const isApiKeyForm = configuring === provider.name && (phase === "form" || phase === "validating");
	const isModelSelect = configuring === provider.name && phase === "selectModel";
	const isOAuth = oauthProvider === provider.name;
	const isLocal = localProvider === provider.name;
	const isExpanded = isApiKeyForm || isModelSelect || isOAuth || isLocal;
	const formRef = useRef<HTMLFormElement>(null);
	const rowRef = useRef<HTMLLIElement>(null);

	useLayoutEffect(() => {
		if (isApiKeyForm) formRef.current?.querySelector("input")?.focus();
	}, [isApiKeyForm]);

	useEffect(() => {
		if (isExpanded && rowRef.current) rowRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
	}, [isExpanded]);

	// The button that opened this screen of the row is gone, and the key has no field here.
	useEffect(() => {
		if (isModelSelect || isOAuth || isLocal) takeLostFocus(rowRef.current);
	}, [isModelSelect, isOAuth, isLocal]);

	const supportsEndpoint = OPENAI_COMPATIBLE.includes(provider.name);
	const needsModel = BYOM_PROVIDERS.includes(provider.name);
	const keyHelp = providerApiKeyHelp(provider) as KeyHelp | null;

	const [showAllModels, setShowAllModels] = useState(false);
	const DEFAULT_VISIBLE = 3;

	const sortedModels = (providerModels || []).slice().sort((a, b) => {
		const aRec = a.recommended ? 1 : 0;
		const bRec = b.recommended ? 1 : 0;
		if (aRec !== bRec) return bRec - aRec;
		const aTime = a.createdAt || 0;
		const bTime = b.createdAt || 0;
		if (aTime !== bTime) return bTime - aTime;
		const aVer = modelVersionScore(a.id);
		const bVer = modelVersionScore(b.id);
		if (aVer !== bVer) return bVer - aVer;
		return (a.displayName || a.id).localeCompare(b.displayName || b.id);
	});

	const filteredModels = sortedModels.filter(
		(m) =>
			!modelSearch ||
			m.displayName.toLowerCase().includes(modelSearch.toLowerCase()) ||
			m.id.toLowerCase().includes(modelSearch.toLowerCase()),
	);

	const hasMoreModels = filteredModels.length > DEFAULT_VISIBLE && !modelSearch;
	const visibleModels = showAllModels || modelSearch ? filteredModels : filteredModels.slice(0, DEFAULT_VISIBLE);
	const hiddenModelCount = filteredModels.length - DEFAULT_VISIBLE;

	const backendModels = localModels.filter((m) => m.backend === selectedBackend);

	return (
		<ListRow
			ref={rowRef}
			title={<span>{provider.displayName}</span>}
			badges={
				<>
					{provider.configured ? <Badge tone="ok">{t("common:status.configured")}</Badge> : null}
					{validationResult?.ok === true ? <Icon name="check-circle" className="text-state-ok" /> : null}
					<Badge>
						{provider.authType === "oauth"
							? t("onboarding:provider.oauth")
							: provider.authType === "local" || provider.keyOptional
								? t("onboarding:provider.local")
								: t("onboarding:provider.apiKey")}
					</Badge>
				</>
			}
			error={validationResult?.ok === false && !isExpanded ? validationResult.message : null}
			actions={
				isExpanded ? null : (
					<Button id={configureButtonId(provider.name)} size="sm" onClick={() => onStartConfigure(provider.name)}>
						{provider.configured ? t("onboarding:provider.chooseModel") : t("common:actions.configure")}
					</Button>
				)
			}
		>
			{isExpanded ? (
				<>
					{isApiKeyForm ? (
						<form ref={formRef} onSubmit={onSaveKey} className="flex flex-col gap-4">
							<TextField
								type="password"
								mono
								label={t("onboarding:provider.apiKey")}
								value={apiKey}
								onInput={setApiKey}
								placeholder={provider.keyOptional ? t("onboarding:provider.apiKeyOptional") : "sk-..."}
								hint={
									keyHelp?.url ? (
										<>
											{keyHelp.text} <ExternalLink href={keyHelp.url}>{keyHelp.label || keyHelp.url}</ExternalLink>
										</>
									) : (
										keyHelp?.text
									)
								}
							/>
							{supportsEndpoint ? (
								<TextField
									mono
									label={t("onboarding:provider.endpointOptional")}
									hint={t("onboarding:provider.endpointHint")}
									value={endpoint}
									onInput={setEndpoint}
									placeholder={provider.defaultBaseUrl || "https://api.example.com/v1"}
								/>
							) : null}
							{needsModel ? (
								<TextField
									mono
									label={t("onboarding:provider.modelId")}
									value={model}
									onInput={setModel}
									placeholder={t("onboarding:provider.modelIdPlaceholder")}
								/>
							) : null}
							{error ? <ErrorPanel message={error} /> : null}
							<Actions>
								<Button size="sm" onClick={onCancelConfigure} disabled={phase === "validating"}>
									{t("common:actions.cancel")}
								</Button>
								<Button type="submit" variant="primary" size="sm" busy={phase === "validating"}>
									{phase === "validating" ? t("common:actions.saving") : t("common:actions.save")}
								</Button>
							</Actions>
							{phase === "validating" ? <Loading label={t("onboarding:provider.discoveringModels")} /> : null}
						</form>
					) : null}
					{isModelSelect ? (
						<div className="flex flex-col gap-4">
							<div>
								<div className="text-label text-ink-strong">{t("onboarding:provider.selectModels")}</div>
								<div className="text-small text-ink-muted">{t("onboarding:provider.selectModelsDescription")}</div>
							</div>
							{(providerModels || []).length > 5 ? (
								<SearchInput
									label={t("onboarding:provider.searchModels")}
									value={modelSearch}
									onInput={setModelSearch}
								/>
							) : null}
							{visibleModels.length === 0 ? (
								<EmptyState compact title={t("onboarding:provider.noModelsMatch")} />
							) : (
								<MultiChoiceCards
									layout="list"
									label={t("onboarding:provider.selectModels")}
									values={[...selectedModels]}
									onChange={(_values, toggled) => onToggleModel(toggled)}
									options={visibleModels.map((m) => modelChoice(m, probeResults.get(m.id)))}
								/>
							)}
							{hasMoreModels ? (
								<Button variant="link" className="self-start" onClick={() => setShowAllModels(!showAllModels)}>
									{showAllModels
										? t("providers:showFewerModels")
										: t("providers:showAllModels", { count: hiddenModelCount })}
								</Button>
							) : null}
							<div className="text-small text-ink-muted">
								{selectedModels.size === 0
									? t("onboarding:provider.noModelsSelected")
									: t("onboarding:provider.modelsSelected", { count: selectedModels.size })}
							</div>
							{error ? <ErrorPanel message={error} /> : null}
							<Actions>
								<Button size="sm" onClick={onCancelConfigure} disabled={savingModels}>
									{t("common:actions.cancel")}
								</Button>
								<Button
									variant="primary"
									size="sm"
									busy={savingModels}
									disabled={selectedModels.size === 0}
									onClick={onSaveModels}
								>
									{savingModels ? t("common:actions.saving") : t("common:actions.save")}
								</Button>
							</Actions>
							{savingModels ? <Loading label={t("onboarding:provider.savingAndValidating")} /> : null}
						</div>
					) : null}
					{isOAuth ? (
						<div className="flex flex-col gap-4">
							{oauthInfo?.status === "device" ? (
								<div className="text-body text-ink">
									{t("onboarding:provider.oauthOpen")}{" "}
									<ExternalLink href={oauthInfo.uri || ""}>{oauthInfo.uri}</ExternalLink>{" "}
									{t("onboarding:provider.oauthEnterCode")} <strong className="font-code">{oauthInfo.code}</strong>
								</div>
							) : (
								<>
									<Loading label={t("onboarding:provider.oauthWaiting")} />
									<TextField
										mono
										label={t("onboarding:provider.callbackUrl")}
										hint={t("onboarding:provider.oauthCallbackHint")}
										placeholder="http://localhost:1455/auth/callback?code=...&state=..."
										value={oauthCallbackInput}
										onInput={setOauthCallbackInput}
										disabled={oauthSubmitting}
									/>
								</>
							)}
							{error ? <ErrorPanel message={error} /> : null}
							<Actions>
								<Button size="sm" onClick={onCancelOAuth}>
									{t("common:actions.cancel")}
								</Button>
								{oauthInfo?.status === "device" ? null : (
									<Button size="sm" busy={oauthSubmitting} onClick={() => onSubmitOAuthCallback(provider.name)}>
										{oauthSubmitting ? t("onboarding:provider.submitting") : t("onboarding:provider.submitCallback")}
									</Button>
								)}
							</Actions>
						</div>
					) : null}
					{isLocal ? (
						<div className="flex flex-col gap-4">
							{sysInfo ? (
								<>
									<div className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-muted">
										<span>{t("onboarding:provider.ram", { totalRamGb: sysInfo.totalRamGb })}</span>
										<span>{t("onboarding:provider.tier", { memoryTier: memoryTierText(sysInfo.memoryTier) })}</span>
										{sysInfo.hasGpu ? (
											<span className="text-state-ok">{t("onboarding:provider.gpuAvailable")}</span>
										) : null}
									</div>
									{sysInfo.isAppleSilicon && (sysInfo.availableBackends || []).length > 0 ? (
										<Field label={t("onboarding:provider.backend")}>
											<ChoiceCards
												layout="list"
												value={selectedBackend}
												onChange={setSelectedBackend}
												options={(sysInfo.availableBackends || []).map((b) => ({
													value: b.id,
													title: b.name,
													meta: b.description,
													disabled: !b.available,
													badges: b.available ? (
														b.id === sysInfo.recommendedBackend ? (
															<Badge tone="info">{t("onboarding:provider.recommended")}</Badge>
														) : null
													) : (
														<Badge>{t("onboarding:provider.notInstalled")}</Badge>
													),
												}))}
											/>
										</Field>
									) : null}
									<Field label={t("onboarding:provider.selectAModel")}>
										{backendModels.length === 0 ? (
											<EmptyState
												compact
												title={t("onboarding:provider.noModelsForBackend", { backend: selectedBackend })}
											/>
										) : (
											<ActionCards
												layout="list"
												onSelect={(id) => {
													const chosen = backendModels.find((m) => m.id === id);
													if (chosen) onConfigureLocalModel(chosen);
												}}
												options={backendModels.map((mdl) => ({
													value: mdl.id,
													title: mdl.displayName,
													meta: t("onboarding:provider.contextTokens", { tokens: formatCompact(mdl.contextWindow) }),
													badges: (
														<>
															<Badge>{formatBytes(mdl.minRamGb * 1024 ** 3)}</Badge>
															{mdl.suggested ? <Badge tone="info">{t("onboarding:provider.recommended")}</Badge> : null}
														</>
													),
												}))}
											/>
										)}
									</Field>
									{saving ? <Loading label={t("onboarding:provider.configuring")} /> : null}
								</>
							) : (
								<Loading label={t("onboarding:provider.loadingSystemInfo")} />
							)}
							{error ? <ErrorPanel message={error} /> : null}
							<Actions>
								<Button size="sm" onClick={onCancelLocal}>
									{t("common:actions.cancel")}
								</Button>
							</Actions>
						</div>
					) : null}
				</>
			) : null}
		</ListRow>
	);
}

// ── ProviderStep ─────────────────────────────────────────────

export function ProviderStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const [providers, setProviders] = useState<ProviderInfo[]>([]);
	const [acpAgents, setAcpAgents] = useState<ExternalAgentInfo[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [showAllProviders, setShowAllProviders] = useState(false);
	const [configuring, setConfiguring] = useState<string | null>(null);
	const [oauthProvider, setOauthProvider] = useState<string | null>(null);
	const [localProvider, setLocalProvider] = useState<string | null>(null);
	const [phase, setPhase] = useState("form");
	const [providerModels, setProviderModels] = useState<ModelSelectorRow[]>([]);
	const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
	const [probeResults, setProbeResults] = useState<Map<string, string | ProbeResult>>(new Map());
	const [modelSearch, setModelSearch] = useState("");
	const [savingModels, setSavingModels] = useState(false);
	const [modelSelectProvider, setModelSelectProvider] = useState<string | null>(null);
	const [apiKey, setApiKey] = useState("");
	const [endpoint, setEndpoint] = useState("");
	const [model, setModel] = useState("");
	const [saving, setSaving] = useState(false);
	const [validationResults, setValidationResults] = useState<Record<string, ValidationResult>>({});
	const [oauthInfo, setOauthInfo] = useState<OAuthInfo | null>(null);
	const [oauthCallbackInput, setOauthCallbackInput] = useState("");
	const [oauthSubmitting, setOauthSubmitting] = useState(false);
	const oauthTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const [sysInfo, setSysInfo] = useState<SysInfo | null>(null);
	const [localModels, setLocalModels] = useState<LocalModel[]>([]);
	const [selectedBackend, setSelectedBackend] = useState<string | null>(null);

	function refreshProviders(): Promise<unknown> {
		return sendRpc<ProviderInfo[]>("providers.available", {}).then((res) => {
			if (res?.ok) setProviders(sortProviders(localizeProviderNames(res.payload || [])));
			return res;
		});
	}

	function refreshAcpAgents(cancelled?: () => boolean): Promise<unknown> {
		return sendRpc<ExternalAgentInfo[]>("external_agents.list", {})
			.then((res) => {
				if (!cancelled?.() && res?.ok) {
					setAcpAgents((res.payload || []).filter((agent) => agent.installed && agent.isAcp));
				}
				return res;
			})
			.catch(() => null);
	}

	useEffect(() => {
		let cancelled = false;
		sendRpc<ProviderInfo[]>("providers.available", {}, { waitForConnection: true }).then((res) => {
			if (cancelled) return;
			if (res.ok) {
				setProviders(sortProviders(localizeProviderNames(res.payload || [])));
				refreshAcpAgents(() => cancelled);
			}
			setLoading(false);
			if (!res.ok) setError(res.error?.message || t("providers:failedToLoadProviders"));
		});
		return () => {
			cancelled = true;
		};
	}, []);

	// A row that closes takes its form away: its button gets the focus back, also once
	// the row has moved among the configured ones.
	const openRow = configuring || oauthProvider || localProvider;
	const lastOpenRow = useRef<string | null>(null);
	useEffect(() => {
		if (openRow) lastOpenRow.current = openRow;
		else if (lastOpenRow.current) takeLostFocus(document.getElementById(configureButtonId(lastOpenRow.current)));
	}, [openRow, providers]);

	useEffect(() => {
		return () => {
			if (oauthTimerRef.current) {
				clearInterval(oauthTimerRef.current);
				oauthTimerRef.current = null;
			}
		};
	}, []);

	function closeAll(): void {
		setConfiguring(null);
		setOauthProvider(null);
		setLocalProvider(null);
		setModelSelectProvider(null);
		setPhase("form");
		setProviderModels([]);
		setSelectedModels(new Set());
		setProbeResults(new Map());
		setModelSearch("");
		setSavingModels(false);
		setApiKey("");
		setEndpoint("");
		setModel("");
		setError(null);
		setOauthInfo(null);
		setOauthCallbackInput("");
		setOauthSubmitting(false);
		setSysInfo(null);
		setLocalModels([]);
		if (oauthTimerRef.current) {
			clearInterval(oauthTimerRef.current);
			oauthTimerRef.current = null;
		}
	}

	async function loadModelsForProvider(providerName: string): Promise<ModelSelectorRow[]> {
		const modelsRes = await sendRpc<RawModelRow[]>("models.list", {});
		const allModels = modelsRes?.ok ? modelsRes.payload || [] : [];
		return allModels.filter((m) => modelBelongsToProvider(providerName, toModelSelectorRow(m))).map(toModelSelectorRow);
	}

	async function openModelSelectForConfiguredApiProvider(provider: ProviderInfo): Promise<boolean> {
		if (provider.authType !== "api-key" || !provider.configured) return false;
		const existingModels = await loadModelsForProvider(provider.name);
		if (existingModels.length === 0) return false;
		const saved = resolveSavedModelSelection(provider.models, existingModels);
		setModelSelectProvider(provider.name);
		setConfiguring(provider.name);
		setProviderModels(existingModels);
		setSelectedModels(saved);
		setPhase("selectModel");
		return true;
	}

	async function onStartConfigure(name: string): Promise<void> {
		closeAll();
		lastOpenRow.current = name;
		const p = providers.find((pr) => pr.name === name);
		if (!p) return;
		if (p.authType === "api-key") {
			setEndpoint(p.baseUrl || "");
			setModel(p.model || "");
			if (await openModelSelectForConfiguredApiProvider(p)) return;
			setConfiguring(name);
			setPhase("form");
		} else if (p.authType === "oauth") {
			startOAuth(p);
		} else if (p.authType === "local") {
			startLocal(p);
		}
	}

	function onSaveKey(e: Event): void {
		e.preventDefault();
		const p = providers.find((pr) => pr.name === configuring);
		if (!p) return;
		if (!(apiKey.trim() || p.keyOptional)) {
			setError(t("onboarding:provider.apiKeyRequired"));
			return;
		}
		if (BYOM_PROVIDERS.includes(p.name) && !model.trim()) {
			setError(t("onboarding:provider.modelIdRequired"));
			return;
		}
		setError(null);
		setPhase("validating");
		const keyVal = apiKey.trim() || p.name;
		const endpointVal = endpoint.trim() || null;
		const modelVal = model.trim() || null;
		const endpointError = providerBaseUrlError(endpointVal);
		if (endpointError) {
			setPhase("form");
			setError(endpointError);
			return;
		}

		validateProviderKey(p.name, keyVal, endpointVal, modelVal)
			.then(async (result: { valid: boolean; error?: string; models?: ModelSelectorRow[] }) => {
				if (!result.valid) {
					setPhase("form");
					setError(result.error || t("common:errors.validationFailed"));
					return;
				}
				if (BYOM_PROVIDERS.includes(p.name)) {
					saveAndFinishByom(p.name, keyVal, endpointVal, modelVal);
					return;
				}
				const saveRes = await saveProviderKey(p.name, keyVal, endpointVal, modelVal);
				if (!saveRes?.ok) {
					setPhase("form");
					setError((saveRes?.error as { message?: string })?.message || t("common:errors.credentialsSaveFailed"));
					return;
				}
				setProviderModels(result.models || []);
				setPhase("selectModel");
			})
			.catch((err: Error) => {
				setPhase("form");
				setError(err?.message || t("common:errors.validationFailed"));
			});
	}

	function probeModelAsync(modelId: string): void {
		setProbeResults((prev) => {
			const next = new Map(prev);
			next.set(modelId, "probing");
			return next;
		});
		testModel(modelId).then((result: { ok: boolean; error?: string }) => {
			setProbeResults((prev) => {
				const next = new Map(prev);
				if (isModelServiceNotConfigured(result.error || "")) next.delete(modelId);
				else
					next.set(
						modelId,
						result.ok ? "ok" : { error: humanizeProbeError(result.error || "Unsupported") as string | undefined },
					);
				return next;
			});
		});
	}

	function onToggleModel(modelId: string): void {
		setSelectedModels((prev) => {
			const next = new Set(prev);
			if (next.has(modelId)) next.delete(modelId);
			else {
				next.add(modelId);
				probeModelAsync(modelId);
			}
			return next;
		});
	}

	async function onSaveSelectedModels(): Promise<boolean> {
		const providerName = modelSelectProvider || configuring;
		if (!providerName) return false;
		const modelIds = Array.from(selectedModels);
		setSavingModels(true);
		setError(null);
		try {
			if (!modelSelectProvider) {
				const p = providers.find((pr) => pr.name === providerName);
				const keyVal = apiKey.trim() || p?.name || "";
				const endpointVal = endpoint.trim() || null;
				const modelVal = model.trim() || (p?.keyOptional && modelIds.length > 0 ? modelIds[0] : null);
				const res = await saveProviderKey(providerName, keyVal, endpointVal, modelVal);
				if (!res?.ok) {
					setSavingModels(false);
					setError((res?.error as { message?: string })?.message || t("common:errors.credentialsSaveFailed"));
					return false;
				}
			}
			const res = await sendRpc("providers.save_models", { provider: providerName, models: modelIds });
			if (!res?.ok) {
				setSavingModels(false);
				setError((res?.error as { message?: string })?.message || t("common:errors.modelPrefsFailed"));
				return false;
			}
			if (modelIds.length > 0) localStorage.setItem("antre-model", modelIds[0]);
			setValidationResults((prev) => ({ ...prev, [providerName]: { ok: true, message: null } }));
			closeAll();
			refreshProviders();
			return true;
		} catch (err) {
			setSavingModels(false);
			setError((err as Error)?.message || t("common:errors.credentialsSaveFailed"));
			return false;
		}
	}

	async function onContinue(): Promise<void> {
		const hasPendingModelSelection =
			phase === "selectModel" && (configuring || modelSelectProvider) && selectedModels.size > 0;
		if (hasPendingModelSelection) {
			const saved = await onSaveSelectedModels();
			if (!saved) return;
		}
		onNext();
	}

	function saveAndFinishByom(
		providerName: string,
		keyVal: string,
		endpointVal: string | null,
		modelVal: string | null,
	): void {
		saveProviderKey(providerName, keyVal, endpointVal, modelVal)
			.then(async (res: { ok?: boolean; error?: { message?: string } } | null) => {
				if (!res?.ok) {
					setPhase("form");
					setError(res?.error?.message || t("common:errors.credentialsSaveFailed"));
					return;
				}
				if (modelVal) {
					const testResult = await testModel(modelVal);
					const modelServiceUnavailable = !testResult.ok && isModelServiceNotConfigured(testResult.error || "");
					if (!(testResult.ok || modelServiceUnavailable)) {
						setPhase("form");
						setError(testResult.error || t("common:errors.modelTestFailed"));
						return;
					}
					await sendRpc("providers.save_models", { provider: providerName, models: [modelVal] });
					localStorage.setItem("antre-model", modelVal);
				}
				setValidationResults((prev) => ({ ...prev, [providerName]: { ok: true, message: null } }));
				setConfiguring(null);
				setPhase("form");
				setProviderModels([]);
				setSelectedModels(new Set());
				setProbeResults(new Map());
				setModelSearch("");
				setApiKey("");
				setEndpoint("");
				setModel("");
				setError(null);
				refreshProviders();
			})
			.catch((err: Error) => {
				setPhase("form");
				setError(err?.message || t("common:errors.credentialsSaveFailed"));
			});
	}

	function startOAuth(p: ProviderInfo): void {
		setOauthProvider(p.name);
		setOauthInfo({ status: "starting" });
		setOauthCallbackInput("");
		setOauthSubmitting(false);
		startProviderOAuth(p.name).then(
			(result: { status: string; authUrl?: string; verificationUrl?: string; userCode?: string; error?: string }) => {
				if (result.status === "already") onOAuthAuthenticated(p.name);
				else if (result.status === "browser") {
					window.open(result.authUrl, "_blank");
					setOauthInfo({ status: "waiting" });
					pollOAuth(p);
				} else if (result.status === "device") {
					setOauthInfo({ status: "device", uri: result.verificationUrl, code: result.userCode });
					pollOAuth(p);
				} else {
					setError(result.error || t("common:errors.oauthStartFailed"));
					setOauthProvider(null);
					setOauthInfo(null);
					setOauthCallbackInput("");
					setOauthSubmitting(false);
				}
			},
		);
	}

	async function onOAuthAuthenticated(providerName: string): Promise<void> {
		const provModels = await loadModelsForProvider(providerName);
		setOauthProvider(null);
		setOauthInfo(null);
		setOauthCallbackInput("");
		setOauthSubmitting(false);
		if (provModels.length > 0) {
			setModelSelectProvider(providerName);
			setConfiguring(providerName);
			setProviderModels(provModels);
			setSelectedModels(new Set());
			setPhase("selectModel");
		} else setValidationResults((prev) => ({ ...prev, [providerName]: { ok: true, message: null } }));
		refreshProviders();
	}

	function pollOAuth(p: ProviderInfo): void {
		let attempts = 0;
		if (oauthTimerRef.current) clearInterval(oauthTimerRef.current);
		oauthTimerRef.current = setInterval(() => {
			attempts++;
			if (attempts > 60) {
				clearInterval(oauthTimerRef.current!);
				oauthTimerRef.current = null;
				setError(t("onboarding:provider.oauthTimedOut"));
				setOauthProvider(null);
				setOauthInfo(null);
				setOauthCallbackInput("");
				setOauthSubmitting(false);
				return;
			}
			sendRpc<{ authenticated?: boolean }>("providers.oauth.status", { provider: p.name }).then((res) => {
				if (res?.ok && res.payload?.authenticated) {
					clearInterval(oauthTimerRef.current!);
					oauthTimerRef.current = null;
					onOAuthAuthenticated(p.name);
				}
			});
		}, 2000);
	}

	function cancelOAuth(): void {
		if (oauthTimerRef.current) {
			clearInterval(oauthTimerRef.current);
			oauthTimerRef.current = null;
		}
		setOauthProvider(null);
		setOauthInfo(null);
		setOauthCallbackInput("");
		setOauthSubmitting(false);
		setError(null);
	}

	function submitOAuthCallback(providerName: string): void {
		const callback = oauthCallbackInput.trim();
		if (!callback) {
			setError(t("onboarding:provider.pasteCallback"));
			return;
		}
		setOauthSubmitting(true);
		setError(null);
		completeProviderOAuth(providerName, callback)
			.then((res: { ok?: boolean; error?: { message?: string } } | null) => {
				if (res?.ok) {
					if (oauthTimerRef.current) {
						clearInterval(oauthTimerRef.current);
						oauthTimerRef.current = null;
					}
					onOAuthAuthenticated(providerName);
					return;
				}
				setError(res?.error?.message || t("common:errors.oauthCallbackFailed"));
			})
			.catch((err: Error) => {
				setError(err?.message || t("common:errors.oauthCallbackFailed"));
			})
			.finally(() => {
				setOauthSubmitting(false);
			});
	}

	function startLocal(p: ProviderInfo): void {
		setLocalProvider(p.name);
		sendRpc<SysInfo>("providers.local.system_info", {}).then((sysRes) => {
			if (!sysRes?.ok) {
				setError((sysRes?.error as { message?: string })?.message || t("common:errors.systemInfoFailed"));
				setLocalProvider(null);
				return;
			}
			setSysInfo(sysRes.payload!);
			setSelectedBackend(sysRes.payload?.recommendedBackend || "GGUF");
			sendRpc<{ recommended?: LocalModel[] }>("providers.local.models", {}).then((modelsRes) => {
				if (modelsRes?.ok) setLocalModels(modelsRes.payload?.recommended || []);
			});
		});
	}

	function configureLocalModel(mdl: LocalModel): void {
		const provName = localProvider;
		setSaving(true);
		setError(null);
		sendRpc("providers.local.configure", { modelId: mdl.id, backend: selectedBackend }).then((res) => {
			setSaving(false);
			if (res?.ok) {
				setLocalProvider(null);
				setSysInfo(null);
				setLocalModels([]);
				setValidationResults((prev) => ({ ...prev, [provName!]: { ok: true, message: null } }));
				refreshProviders();
			} else setError((res?.error as { message?: string })?.message || t("common:errors.configureModelFailed"));
		});
	}

	function cancelLocal(): void {
		setLocalProvider(null);
		setSysInfo(null);
		setLocalModels([]);
		setError(null);
	}

	if (loading) return <Loading block label={t("onboarding:provider.loadingLlms")} />;

	const configuredProviders = providers.filter((p) => p.configured);
	const recommendedProviders = providers.filter((p) => p.configured || RECOMMENDED_PROVIDERS.has(p.name));
	const otherProviders = providers.filter((p) => !(p.configured || RECOMMENDED_PROVIDERS.has(p.name)));
	const otherIsActive = otherProviders.some(
		(p) => configuring === p.name || oauthProvider === p.name || localProvider === p.name,
	);
	const showOther = showAllProviders || otherIsActive;

	function renderProviderRow(p: ProviderInfo): VNode {
		return (
			<OnboardingProviderRow
				key={p.name}
				provider={p}
				configuring={configuring}
				phase={configuring === p.name ? phase : "form"}
				providerModels={configuring === p.name ? providerModels : []}
				selectedModels={configuring === p.name ? selectedModels : new Set()}
				probeResults={configuring === p.name ? probeResults : new Map()}
				modelSearch={configuring === p.name ? modelSearch : ""}
				setModelSearch={setModelSearch}
				oauthProvider={oauthProvider}
				oauthInfo={oauthInfo}
				oauthCallbackInput={oauthCallbackInput}
				setOauthCallbackInput={setOauthCallbackInput}
				oauthSubmitting={oauthSubmitting}
				localProvider={localProvider}
				sysInfo={sysInfo}
				localModels={localModels}
				selectedBackend={selectedBackend}
				setSelectedBackend={setSelectedBackend}
				apiKey={apiKey}
				setApiKey={setApiKey}
				endpoint={endpoint}
				setEndpoint={setEndpoint}
				model={model}
				setModel={setModel}
				saving={saving}
				savingModels={savingModels}
				error={configuring === p.name || oauthProvider === p.name || localProvider === p.name ? error : null}
				validationResult={validationResults[p.name] || null}
				onStartConfigure={onStartConfigure}
				onCancelConfigure={closeAll}
				onSaveKey={onSaveKey}
				onToggleModel={onToggleModel}
				onSaveModels={onSaveSelectedModels}
				onSubmitOAuthCallback={submitOAuthCallback}
				onCancelOAuth={cancelOAuth}
				onConfigureLocalModel={configureLocalModel}
				onCancelLocal={cancelLocal}
			/>
		);
	}

	return (
		<Step
			title={t("onboarding:provider.addLlms")}
			description={t("onboarding:provider.addLlmsDescription")}
			headerActions={
				<ButtonLink href="https://antre-ai.github.io/docs/choosing-a-provider" external variant="link">
					{t("onboarding:provider.helpMeChoose")}
				</ButtonLink>
			}
		>
			{acpAgents.length > 0 ? (
				<Notice tone="neutral" title={t("onboarding:provider.detectedAcpAgents")} data-testid="detected-acp-agents">
					<div className="flex flex-wrap gap-2 py-1">
						{acpAgents.map((agent) => (
							<Badge key={agent.kind} tone="ok">
								{agent.name}
							</Badge>
						))}
					</div>
					{t("onboarding:provider.acpAgentsHint")}
				</Notice>
			) : null}
			{configuredProviders.length > 0 ? (
				<Notice tone="neutral" title={t("onboarding:provider.detectedProviders")}>
					<div className="flex flex-wrap gap-2 py-1">
						{configuredProviders.map((p) => (
							<Badge key={p.name} tone="ok">
								{p.displayName}
							</Badge>
						))}
					</div>
				</Notice>
			) : null}
			{recommendedProviders.length > 0 ? (
				<Section title={t("onboarding:provider.recommended")}>
					<List label={t("onboarding:provider.recommended")}>{recommendedProviders.map(renderProviderRow)}</List>
				</Section>
			) : null}
			{otherProviders.length > 0 ? (
				<>
					<Button
						variant="ghost"
						className="self-start"
						icon={showOther ? "chevron-down" : "chevron-right"}
						aria-expanded={showOther}
						onClick={() => setShowAllProviders((v) => !v)}
					>
						{t("onboarding:provider.allProviders", { count: otherProviders.length })}
					</Button>
					{showOther ? (
						<List label={t("onboarding:provider.allProviders", { count: otherProviders.length })}>
							{otherProviders.map(renderProviderRow)}
						</List>
					) : null}
				</>
			) : null}
			{error && !configuring && !oauthProvider && !localProvider ? <ErrorPanel message={error} /> : null}
			<StepActions onBack={onBack} onSkip={onNext}>
				<Button
					variant={configuring ? "neutral" : "primary"}
					size="lg"
					onClick={onContinue}
					disabled={phase === "validating" || savingModels}
				>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
