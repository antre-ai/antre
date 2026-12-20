// Picks a model that runs on this machine: a recommended one, or any from Hugging Face.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { ActionCards, type Choice, ChoiceCards } from "../components/ui/ChoiceCards";
import { CodeBlock } from "../components/ui/CodeBlock";
import { RefusalNotice } from "../components/ui/Failures";
import { Field, Fieldset } from "../components/ui/Field";
import { TextField } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { EmptyState, Loading } from "../components/ui/States";
import { formatCompact } from "../format";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { reasonOf } from "../refusal";
import { serverText } from "../server-text";
import { showModelDownloadProgress } from "./LocalDownload";
import { refreshProviderViews } from "./refresh-views";
import { SetupSearch } from "./SetupSearch";
import { focusField, focusFieldAtFault, isShown, type SetupStep, showStep } from "./setup";
import type { BackendInfo, HfSearchResult, LocalModelInfo, ModelsData, ProviderInfo, SystemInfo } from "./types";

const SEARCH_DELAY_MS = 500;
const SEARCH_MIN_LENGTH = 2;
const SEARCH_LIMIT = 15;
/** Its models are single files: the repository alone does not say which one. */
const GGUF = "GGUF";
const MLX = "MLX";
const FILENAME_FIELD = "gguf-filename";

/** Where a repository was chosen: what is said about it is drawn there. */
type RepositorySource = "search" | "fields";

interface LocalSetup {
	/** Null while it is being read. */
	system: Signal<SystemInfo | null>;
	models: Signal<LocalModelInfo[]>;
	/** Why nothing can be chosen here. */
	failure: Signal<string>;
	backend: Signal<string>;
	query: Signal<string>;
	searching: Signal<boolean>;
	/** Null before the first search. */
	results: Signal<HfSearchResult[] | null>;
	searchError: Signal<string>;
	repo: Signal<string>;
	filename: Signal<string>;
	filenameError: Signal<string>;
	repoError: Signal<string>;
	/** The repository being configured; empty while none is. */
	configuring: Signal<string>;
	refusal: Signal<{ source: RepositorySource; model: string; reason: string } | null>;
	search: () => void;
	typeQuery: (query: string) => void;
	chooseResult: (result: HfSearchResult) => void;
	chooseRepo: () => void;
	chooseModel: (model: LocalModelInfo) => void;
}

/** The server calls a tier "medium (16GB)"; the memory is said beside it. */
function tierText(memoryTier: string): string {
	return serverText(`providers:localModels.tiers.${memoryTier.split(" ")[0]}`, memoryTier);
}

/** What a backend is good for on this machine. */
function backendText(backend: BackendInfo, system: SystemInfo): string {
	if (backend.id === MLX) return t(`providers:localModels.backends.${backend.available ? "mlx" : "mlxMissing"}`);
	if (backend.id !== GGUF) return backend.description;
	const acceleration = [system.hasMetal && "Metal", system.hasCuda && "CUDA", system.hasVulkan && "Vulkan"]
		.filter(Boolean)
		.join("/");
	if (acceleration) return t("providers:localModels.backends.ggufAccelerated", { acceleration });
	return t(`providers:localModels.backends.${system.hasGpu ? "ggufGpu" : "ggufCpu"}`);
}

function SystemFacts({ system }: { system: SystemInfo }): VNode {
	const facts = [
		t("providers:localModels.ram", { gb: system.totalRamGb }),
		tierText(system.memoryTier),
		system.hasGpu ? t("providers:localModels.gpuAvailable") : "",
	].filter(Boolean);
	const choosesBackend = system.isAppleSilicon && system.availableBackends?.length > 0;
	const used = system.availableBackends?.find(({ id }) => id === system.recommendedBackend);
	return (
		<Notice tone="neutral" title={t("providers:localModels.systemInfo")}>
			{facts.join(" · ")}
			{!choosesBackend && used ? (
				<div>
					{t("providers:localModels.backend")} {used.name} · {backendText(used, system)}
				</div>
			) : null}
		</Notice>
	);
}

function backendOption(backend: BackendInfo, system: SystemInfo): Choice<string> {
	let badge: VNode | null = null;
	if (!backend.available) badge = <Badge>{t("providers:localModels.notInstalled")}</Badge>;
	else if (backend.id === system.recommendedBackend)
		badge = <Badge tone="info">{t("providers:localModels.recommended")}</Badge>;
	return {
		value: backend.id,
		title: backend.name,
		meta: backendText(backend, system),
		disabled: !backend.available,
		badges: badge,
	};
}

/** How to get a backend that is not on this machine yet. */
function InstallHint({ backend }: { backend: BackendInfo }): VNode {
	const commands = backend.installCommands || ["pip install mlx-lm"];
	return (
		<Notice tone="neutral" title={backend.name}>
			<div className="flex flex-col gap-2">
				{commands.length === 1 ? t("providers:localModels.installWith") : t("providers:localModels.installWithAny")}
				{commands.map((command) => (
					<CodeBlock key={command} wrap label={command} text={command} />
				))}
			</div>
		</Notice>
	);
}

function BackendChoice({ setup, system }: { setup: LocalSetup; system: SystemInfo }): VNode | null {
	const backends = system.availableBackends || [];
	if (!system.isAppleSilicon || backends.length === 0) return null;
	const missing = backends.find(({ id, available }) => id === MLX && !available);
	return (
		<>
			<Field label={t("providers:localModels.inferenceBackend")}>
				<ChoiceCards
					layout="list"
					value={setup.backend.value}
					onChange={(id) => {
						setup.backend.value = id;
					}}
					options={backends.map((backend) => backendOption(backend, system))}
				/>
			</Field>
			{missing ? <InstallHint backend={missing} /> : null}
		</>
	);
}

function modelOption(model: LocalModelInfo, totalRamGb: number): Choice<string> {
	const detected = Number.isFinite(totalRamGb) ? totalRamGb : 0;
	const fits = detected >= model.minRamGb;
	return {
		value: model.id,
		title: model.displayName,
		disabled: !fits,
		meta: (
			<>
				{t("providers:localModels.contextTokens", { tokens: formatCompact(model.contextWindow) })}
				{fits ? null : (
					<span className="block text-state-error">
						{t("providers:localModels.insufficientRamWarning", { detected, required: model.minRamGb })}
					</span>
				)}
			</>
		),
		badges: (
			<>
				<Badge>{t("providers:localModels.minRamBadge", { gb: model.minRamGb })}</Badge>
				{model.suggested && fits ? <Badge tone="info">{t("providers:localModels.recommended")}</Badge> : null}
				{fits ? null : <Badge tone="warn">{t("providers:localModels.insufficientRam")}</Badge>}
			</>
		),
	};
}

function RecommendedModels({ setup, system }: { setup: LocalSetup; system: SystemInfo }): VNode {
	const backend = setup.backend.value;
	const models = setup.models.value.filter((model) => model.backend === backend);
	return (
		<Field label={t("providers:localModels.selectAModel")}>
			{models.length === 0 ? (
				<EmptyState compact title={t("providers:localModels.noModelsForBackend", { backend })} />
			) : (
				<ActionCards
					layout="list"
					options={models.map((model) => modelOption(model, system.totalRamGb))}
					onSelect={(id) => {
						const chosen = models.find((model) => model.id === id);
						if (chosen) setup.chooseModel(chosen);
					}}
				/>
			)}
		</Field>
	);
}

function resultOption(result: HfSearchResult, configuring: string): Choice<string> {
	return {
		value: result.id,
		title: result.displayName,
		meta: <span className="font-code">{result.id}</span>,
		busy: configuring === result.id,
		badges: (
			<>
				{result.downloads ? <Badge icon="download">{formatCompact(result.downloads)}</Badge> : null}
				{result.likes ? <Badge icon="heart">{formatCompact(result.likes)}</Badge> : null}
			</>
		),
	};
}

function SearchResults({ setup }: { setup: LocalSetup }): VNode | null {
	const results = setup.results.value;
	if (setup.searchError.value) {
		return (
			<Notice tone="error" title={t("providers:localModels.searchFailed")}>
				{setup.searchError.value}
			</Notice>
		);
	}
	if (!results) return null;
	if (results.length === 0) return <EmptyState compact title={t("providers:page.noMatches")} />;
	const refusal = setup.refusal.value;
	return (
		<>
			<div className="-m-1 max-h-[38dvh] overflow-y-auto p-1">
				<ActionCards
					layout="list"
					label={t("providers:localModels.searchHuggingFace")}
					options={results.map((result) => resultOption(result, setup.configuring.value))}
					onSelect={(id) => {
						const chosen = results.find((result) => result.id === id);
						if (chosen) setup.chooseResult(chosen);
					}}
				/>
			</div>
			{refusal?.source === "search" ? <RefusalNotice title={refusal.model} reason={refusal.reason} /> : null}
		</>
	);
}

function HuggingFaceSearch({ setup }: { setup: LocalSetup }): VNode {
	const { query, searching } = setup;
	const label = t("providers:localModels.searchHuggingFace");
	return (
		<div className="flex flex-col gap-2">
			<Field label={label}>
				<div className="flex gap-2">
					<SetupSearch
						className="min-w-0 flex-1"
						label={label}
						placeholder={t("providers:page.searchModels")}
						value={query.value}
						onInput={setup.typeQuery}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || event.isComposing) return;
							event.preventDefault();
							setup.search();
						}}
					/>
					<Button busy={searching.value} onClick={setup.search}>
						{searching.value ? t("providers:localModels.searching") : t("providers:localModels.search")}
					</Button>
				</div>
			</Field>
			<SearchResults setup={setup} />
		</div>
	);
}

function repoExample(backend: string): string {
	return backend === MLX ? "mlx-community/Model-Name" : "TheBloke/Model-GGUF";
}

function RepositoryFields({ setup }: { setup: LocalSetup }): VNode {
	const { backend, repo, repoError, filename, filenameError, configuring, refusal } = setup;
	const busy = configuring.value !== "";
	return (
		<Fieldset legend={t("providers:localModels.orEnterRepoUrl")} className="scroll-mb-4">
			<TextField
				hideLabel
				mono
				label={t("providers:localModels.orEnterRepoUrl")}
				error={repoError.value}
				placeholder={repoExample(backend.value)}
				value={repo.value}
				onInput={(value) => {
					repo.value = value;
					repoError.value = "";
				}}
			/>
			{backend.value === GGUF ? (
				<TextField
					mono
					required
					name={FILENAME_FIELD}
					label={t("providers:localModels.ggufFilename")}
					hint={t("providers:localModels.ggufFilenameRequired")}
					error={filenameError.value}
					placeholder="model-q4_k_m.gguf"
					value={filename.value}
					onInput={(value) => {
						filename.value = value;
						filenameError.value = "";
					}}
				/>
			) : null}
			{refusal.value?.source === "fields" ? <RefusalNotice reason={refusal.value.reason} /> : null}
			<Button type="submit" className="self-start" busy={busy}>
				{busy ? t("providers:localModels.configuring") : t("providers:localModels.use")}
			</Button>
		</Fieldset>
	);
}

function LocalModelsContent({ setup }: { setup: LocalSetup }): VNode {
	const system = setup.system.value;
	if (setup.failure.value) return <Notice tone="error">{setup.failure.value}</Notice>;
	if (!system) return <Loading label={t("providers:localModels.loadingSystemInfo")} />;
	return (
		<>
			<SystemFacts system={system} />
			<BackendChoice setup={setup} system={system} />
			<RecommendedModels setup={setup} system={system} />
			<HuggingFaceSearch setup={setup} />
			<RepositoryFields setup={setup} />
		</>
	);
}

export function showLocalModels(provider: ProviderInfo, onBack: () => void): void {
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let lastSearch = 0;

	const setup: LocalSetup = {
		system: signal(null),
		models: signal([]),
		failure: signal(""),
		backend: signal(GGUF),
		query: signal(""),
		searching: signal(false),
		results: signal(null),
		searchError: signal(""),
		repo: signal(""),
		filename: signal(""),
		filenameError: signal(""),
		repoError: signal(""),
		configuring: signal(""),
		refusal: signal(null),
		search: () => void search(),
		typeQuery,
		chooseResult,
		chooseRepo,
		chooseModel,
	};
	const { backend, query, searching, results, searchError, configuring, refusal } = setup;
	const { repo, repoError, filename, filenameError } = setup;
	const back = (): void => showLocalModels(provider, onBack);

	async function load(): Promise<void> {
		const system = await sendRpc<SystemInfo>("providers.local.system_info", {});
		if (!(system?.ok && system.payload)) {
			setup.failure.value = reasonOf(system?.error, t("providers:localModels.failedToGetSystemInfo"));
			return;
		}
		const models = await sendRpc<ModelsData>("providers.local.models", {});
		if (!models?.ok) {
			setup.failure.value = reasonOf(models?.error, t("providers:localModels.failedToGetModels"));
			return;
		}
		backend.value = system.payload.recommendedBackend || GGUF;
		setup.models.value = models.payload?.recommended || [];
		setup.system.value = system.payload;
	}

	async function search(): Promise<void> {
		clearTimeout(searchTimer);
		const text = query.value.trim();
		if (!text) return;
		const searchId = ++lastSearch;
		searching.value = true;
		const res = await sendRpc<{ results?: HfSearchResult[] }>("providers.local.search_hf", {
			query: text,
			backend: backend.value,
			limit: SEARCH_LIMIT,
		});
		// The text changed since: a later search has the answer to show.
		if (searchId !== lastSearch) return;
		searching.value = false;
		searchError.value = res?.ok ? "" : reasonOf(res?.error, t("providers:localModels.searchFailed"));
		results.value = res?.payload?.results || [];
	}

	function typeQuery(text: string): void {
		query.value = text;
		clearTimeout(searchTimer);
		if (text.trim().length >= SEARCH_MIN_LENGTH) searchTimer = setTimeout(() => void search(), SEARCH_DELAY_MS);
	}

	async function configure(
		model: { repo: string; backend: string; file?: string; name: string },
		source: RepositorySource,
	): Promise<void> {
		if (configuring.value) return;
		configuring.value = model.repo;
		refusal.value = null;
		const params: Record<string, string> = { hfRepo: model.repo, backend: model.backend };
		if (model.file) params.hfFilename = model.file;
		const res = await sendRpc<{ modelId: string }>("providers.local.configure_custom", params);
		configuring.value = "";
		if (!(res?.ok && res.payload)) {
			const reason = reasonOf(res?.error, t("providers:localModels.configureFailed"));
			refusal.value = { source, model: model.name, reason };
			return;
		}
		refreshProviderViews();
		if (isShown(step)) showModelDownloadProgress({ id: res.payload.modelId, displayName: model.name }, provider, back);
	}

	function chooseResult(result: HfSearchResult): void {
		if (result.backend !== GGUF) {
			void configure({ repo: result.id, backend: result.backend, name: result.displayName }, "search");
			return;
		}
		backend.value = GGUF;
		repo.value = result.id;
		repoError.value = "";
		focusField(`[name="${FILENAME_FIELD}"]`);
	}

	function chooseRepo(): void {
		const repository = repo.value.trim();
		const file = filename.value.trim();
		if (!repository) {
			repoError.value = t("providers:localModels.repoRequired", { example: repoExample(backend.value) });
			focusFieldAtFault();
			return;
		}
		if (backend.value !== GGUF) {
			void configure({ repo: repository, backend: backend.value, name: repository }, "fields");
		} else if (file) {
			void configure({ repo: repository, backend: GGUF, file, name: repository }, "fields");
		} else {
			filenameError.value = t("providers:localModels.ggufFilenameRequired");
			focusFieldAtFault();
		}
	}

	function chooseModel(model: LocalModelInfo): void {
		const request = sendRpc("providers.local.configure", { modelId: model.id, backend: backend.value });
		showModelDownloadProgress(model, provider, back, request);
	}

	const step: SetupStep = {
		title: () => provider.displayName,
		content: () => <LocalModelsContent setup={setup} />,
		onSubmit: chooseRepo,
		onBack,
		onLeave: () => clearTimeout(searchTimer),
	};
	showStep(step);
	void load();
}
