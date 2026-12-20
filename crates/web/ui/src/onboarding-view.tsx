// ── Onboarding wizard ──────────────────────────────────────
//
// Multi-step setup page shown to first-time users.
// Steps: Auth (conditional) → Import (conditional) → Provider →
// Voice (conditional) → Skills → Remote Access → Channel → Identity → Summary
// No new Rust code — all existing RPC methods and REST endpoints.

import { type ComponentChildren, render, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { fetchChannelStatus } from "./channel-utils";
import { RichText } from "./components/RichText";
import { Badge, type Tone } from "./components/ui/Badge";
import { Button, ButtonLink } from "./components/ui/Button";
import { ExternalLink } from "./components/ui/ExternalLink";
import { Icon, type IconName } from "./components/ui/Icon";
import { keepFocus } from "./components/ui/kept-focus";
import { List, ListRow } from "./components/ui/List";
import { Loading } from "./components/ui/States";
import { Stepper } from "./components/ui/Steps";
import { EntryBrand } from "./entry-brand";
import { formatBytes, formatList } from "./format";
import { get as getGon, refresh as refreshGon } from "./gon";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { agentDisplayName } from "./identity-utils";
// ── Sub-module imports ──────────────────────────────────────
import { ensureWsConnected, Step, StepActions } from "./onboarding/shared";
import { AuthStep } from "./onboarding/steps/AuthStep";
import { ChannelStep } from "./onboarding/steps/ChannelStep";
import { channelDisplayLabel } from "./onboarding/steps/channel-forms";
import { IdentityStep } from "./onboarding/steps/IdentityStep";
import { ImportStep } from "./onboarding/steps/ImportStep";
import { ProviderStep } from "./onboarding/steps/ProviderStep";
import { RemoteAccessStep } from "./onboarding/steps/RemoteAccessStep";
import { SkillsStep } from "./onboarding/steps/SkillsStep";
import { VoiceStep } from "./onboarding/steps/VoiceStep";
import type { ExternalAgentInfo, IdentityInfo } from "./onboarding/types";
import { backendName } from "./sandbox-backends";
import { lastSessionPath } from "./session-path";
import { UnreachableNotice } from "./unreachable-notice";
import { fetchVoiceProviders } from "./voice-utils";

// ── Summary step helpers ─────────────────────────────────────

const LOW_MEMORY_THRESHOLD = 2 * 1024 * 1024 * 1024;

/** A translated sentence with its interpolated values rendered in bold. */
function Emphasized({ k, values }: { k: string; values: Record<string, string | number> }): VNode {
	const marks = Object.keys(values);
	const sentinel = (i: number) => `\uE000${i}\uE000`;
	const text = t(k, Object.fromEntries(marks.map((name, i) => [name, sentinel(i)])));
	const parts = text.split(/\uE000(\d+)\uE000/);
	return (
		<>
			{parts.map((part, i) =>
				i % 2 === 1 ? (
					<span key={i} className="font-medium text-ink">
						{values[marks[Number(part)]]}
					</span>
				) : (
					part
				),
			)}
		</>
	);
}

type SummaryState = "ok" | "warn" | "error" | "info";

const STATE_ICONS: Record<SummaryState, { name: IconName; className: string }> = {
	ok: { name: "check-circle", className: "text-state-ok" },
	warn: { name: "warn", className: "text-state-warn" },
	error: { name: "x-circle", className: "text-state-error" },
	info: { name: "info", className: "text-ink-muted" },
};

const CHANNEL_STATES: Record<string, { tone: Tone; text: string }> = {
	connected: { tone: "ok", text: "common:status.connected" },
	disconnected: { tone: "warn", text: "common:status.disconnected" },
	error: { tone: "error", text: "onboarding:summary.channelError" },
};

function ChannelState({ status }: { status: string }): VNode {
	const state = CHANNEL_STATES[status];
	return (
		<Badge size="sm" tone={state?.tone ?? "warn"}>
			{state ? t(state.text) : status}
		</Badge>
	);
}

function SummaryRow({
	state,
	label,
	children,
}: {
	state: SummaryState;
	label: string;
	children: ComponentChildren;
}): VNode {
	const { name, className } = STATE_ICONS[state];
	return (
		<ListRow
			title={label}
			leading={<Icon name={name} className={`mt-0.5 self-start ${className}`} />}
			meta={<div className="mt-1">{children}</div>}
		/>
	);
}

/** Several short facts on one line, kept apart. */
function FactLine({ children }: { children: ComponentChildren }): VNode {
	return <div className="flex flex-wrap gap-x-4 gap-y-1">{children}</div>;
}

/** The names of what is there, in one line. */
function FoundBadges({ items }: { items: { id: string; name: string }[] }): VNode {
	return (
		<div className="flex flex-wrap gap-1">
			{items.map((item) => (
				<Badge key={item.id} tone="ok" size="sm">
					{item.name}
				</Badge>
			))}
		</div>
	);
}

// ── Summary step types ──────────────────────────────────────

interface SummaryProvider {
	name: string;
	displayName: string;
	configured: boolean;
}

interface SummaryChannel {
	type: string;
	account_id: string;
	status: string;
}

interface SummaryVoiceProvider {
	name: string;
	/** Wanted, by default all of them; it works once it is also `available`: a key, or a local server. */
	enabled: boolean;
	available: boolean;
}

interface SummaryVoice {
	tts: SummaryVoiceProvider[];
	stt: SummaryVoiceProvider[];
}

function worksNow(provider: SummaryVoiceProvider): boolean {
	return provider.enabled && provider.available;
}

interface SummarySkills {
	enabledCategories: number;
	totalCategories: number;
	enabledSkills: number;
	totalSkills: number;
}

interface SummaryData {
	identity: IdentityInfo | null;
	mem: { total?: number; available?: number } | null;
	update: { available?: boolean; latest_version?: string; release_url?: string } | null;
	voiceEnabled: boolean;
	providers: SummaryProvider[];
	channels: SummaryChannel[];
	tailscale: { tailscale_up?: boolean; installed?: boolean } | null;
	voice: SummaryVoice | null;
	sandbox: { backend?: string } | null;
	skills: SummarySkills | null;
	externalAgents: ExternalAgentInfo[];
}

// ── SummaryStep ─────────────────────────────────────────────

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: summary step fetches multiple data sources and renders conditional sections
function SummaryStep({ onBack, onFinish }: { onBack: () => void; onFinish: () => void }): VNode {
	const [loading, setLoading] = useState(true);
	const [data, setData] = useState<SummaryData | null>(null);

	useEffect(() => {
		let cancelled = false;

		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: parallel data fetches and conditional gon reads
		async function load(): Promise<void> {
			await refreshGon();

			const identity = getGon("identity") as IdentityInfo | null;
			const mem = getGon("mem") as { total?: number; available?: number } | null;
			const update = getGon("update") as {
				available?: boolean;
				latest_version?: string;
				release_url?: string;
			} | null;
			const voiceEnabled = getGon("voice_enabled") === true;

			const [providersRes, channelsRes, tailscaleRes, voiceRes, bootstrapRes, skillsRes, externalAgentsRes] =
				await Promise.all([
					(
						sendRpc("providers.available", {}) as Promise<{
							ok?: boolean;
							payload?: SummaryProvider[];
						}>
					).catch(() => null),
					(
						fetchChannelStatus() as Promise<{
							ok?: boolean;
							payload?: { channels?: SummaryChannel[] };
						}>
					).catch(() => null),
					fetch("/api/tailscale/status")
						.then((r) =>
							r.ok
								? (r.json() as Promise<{
										tailscale_up?: boolean;
										installed?: boolean;
									}>)
								: null,
						)
						.catch(() => null),
					voiceEnabled
						? (
								fetchVoiceProviders() as Promise<{
									ok?: boolean;
									payload?: SummaryVoice;
								}>
							).catch(() => null)
						: Promise.resolve(null),
					fetch(
						"/api/bootstrap?include_channels=false&include_sessions=false&include_models=false&include_projects=false&include_counts=false&include_identity=false",
					)
						.then((r) =>
							r.ok
								? (r.json() as Promise<{
										sandbox?: { backend?: string };
									}>)
								: null,
						)
						.catch(() => null),
					(
						sendRpc("skills.bundled.categories", {}) as Promise<{
							ok?: boolean;
							payload?: { categories?: { name: string; count: number; enabled: boolean }[]; total_skills?: number };
						}>
					).catch(() => null),
					(
						sendRpc("external_agents.list", {}) as Promise<{
							ok?: boolean;
							payload?: ExternalAgentInfo[];
						}>
					).catch(() => null),
				]);

			if (cancelled) return;

			const skillsCats = skillsRes?.ok ? skillsRes.payload?.categories || [] : [];
			const skillsTotal = skillsRes?.ok ? skillsRes.payload?.total_skills || 0 : 0;
			const skillsEnabledCats = skillsCats.filter((c) => c.enabled);
			const externalAgents = externalAgentsRes?.ok ? externalAgentsRes.payload || [] : [];

			setData({
				identity,
				mem,
				update,
				voiceEnabled,
				providers: providersRes?.ok ? providersRes.payload || [] : [],
				channels: channelsRes?.ok ? channelsRes.payload?.channels || [] : [],
				tailscale: tailscaleRes,
				voice: voiceRes?.ok ? voiceRes.payload || { tts: [], stt: [] } : null,
				sandbox: bootstrapRes?.sandbox || null,
				skills: skillsCats.length
					? {
							enabledCategories: skillsEnabledCats.length,
							totalCategories: skillsCats.length,
							enabledSkills: skillsEnabledCats.reduce((sum, c) => sum + c.count, 0),
							totalSkills: skillsTotal,
						}
					: null,
				externalAgents,
			});
			setLoading(false);
		}

		load();
		return () => {
			cancelled = true;
		};
	}, []);

	if (loading || !data) {
		return <Loading block label={t("onboarding:summary.loadingSummary")} />;
	}

	const activeModel = localStorage.getItem("antre-model");
	const configuredProviders = data.providers.filter((p) => p.configured);
	const installedAcpAgents = data.externalAgents.filter((agent) => agent.installed && agent.isAcp);
	const hasConfiguredLlm = configuredProviders.length > 0;
	const hasAcpOnlyAgent = !hasConfiguredLlm && installedAcpAgents.length > 0;

	return (
		<Step title={t("onboarding:summary.title")} description={t("onboarding:summary.description")}>
			<List label={t("onboarding:summary.title")}>
				{/* Identity */}
				<SummaryRow
					state={data.identity?.user_name && data.identity?.name ? "ok" : "warn"}
					label={t("onboarding:summary.identityLabel")}
				>
					{data.identity?.user_name && data.identity?.name ? (
						<FactLine>
							<span>
								<Emphasized k="onboarding:summary.youLabel" values={{ name: data.identity.user_name }} />
							</span>
							<span>
								<Emphasized
									k="onboarding:summary.agentLabel"
									values={{ emoji: data.identity.emoji || "", name: agentDisplayName(data.identity.name) }}
								/>
							</span>
						</FactLine>
					) : (
						<span className="text-state-warn">{t("onboarding:summary.identityNotConfigured")}</span>
					)}
				</SummaryRow>

				{/* LLMs */}
				<SummaryRow
					state={hasConfiguredLlm ? "ok" : hasAcpOnlyAgent ? "info" : "error"}
					label={t("onboarding:summary.llmsLabel")}
				>
					{hasConfiguredLlm ? (
						<div className="flex flex-col gap-1">
							<FoundBadges
								items={configuredProviders.map(({ name, displayName }) => ({ id: name, name: displayName }))}
							/>
							{activeModel ? (
								<div>
									<Emphasized k="onboarding:summary.activeModel" values={{ model: activeModel }} />
								</div>
							) : null}
						</div>
					) : hasAcpOnlyAgent ? (
						<span>{t("onboarding:summary.acpOnly")}</span>
					) : (
						<span className="text-state-error">{t("onboarding:summary.noLlmsConfigured")}</span>
					)}
				</SummaryRow>

				{/* ACP Agents */}
				<SummaryRow
					state={installedAcpAgents.length > 0 ? "ok" : "info"}
					label={t("onboarding:summary.acpAgentsLabel")}
				>
					{installedAcpAgents.length > 0 ? (
						<div className="flex flex-col gap-1">
							<FoundBadges items={installedAcpAgents.map(({ kind, name }) => ({ id: kind, name }))} />
							<div>{t("onboarding:summary.acpAvailable")}</div>
						</div>
					) : (
						t("onboarding:summary.noAcpAgents")
					)}
				</SummaryRow>

				{/* Channels */}
				<SummaryRow
					state={
						data.channels.length > 0
							? data.channels.some((c) => c.status === "error")
								? "error"
								: data.channels.some((c) => c.status === "disconnected")
									? "warn"
									: "ok"
							: "info"
					}
					label={t("onboarding:summary.channelsLabel")}
				>
					{data.channels.length > 0 ? (
						<div className="flex flex-col gap-1">
							{data.channels.map((ch) => (
								<div key={`${ch.type}/${ch.account_id}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
									<span className="font-medium text-ink">{channelDisplayLabel(ch.type)}</span>
									<span className="break-all">{ch.account_id}</span>
									<ChannelState status={ch.status} />
								</div>
							))}
						</div>
					) : (
						t("onboarding:summary.noChannelsConfigured")
					)}
				</SummaryRow>

				{/* Skills */}
				{data.skills && (
					<SummaryRow
						state={data.skills.enabledCategories > 0 ? "ok" : "info"}
						label={t("onboarding:summary.skillsLabel")}
					>
						<Emphasized
							k="onboarding:summary.skillsEnabled"
							values={{
								skills: data.skills.enabledSkills,
								categories: `${data.skills.enabledCategories}/${data.skills.totalCategories}`,
							}}
						/>
					</SummaryRow>
				)}

				{/* System Memory */}
				<SummaryRow
					state={data.mem?.total && data.mem.total < LOW_MEMORY_THRESHOLD ? "warn" : "ok"}
					label={t("onboarding:summary.systemMemory")}
				>
					{data.mem ? (
						<>
							<FactLine>
								<span>
									<Emphasized k="onboarding:summary.totalMemory" values={{ size: formatBytes(data.mem.total) }} />
								</span>
								<span>
									<Emphasized
										k="onboarding:summary.availableMemory"
										values={{ size: formatBytes(data.mem.available) }}
									/>
								</span>
							</FactLine>
							{data.mem.total && data.mem.total < LOW_MEMORY_THRESHOLD ? (
								<div className="text-state-warn mt-1">{t("onboarding:summary.lowMemory")}</div>
							) : null}
						</>
					) : (
						t("onboarding:summary.memoryUnavailable")
					)}
				</SummaryRow>

				{/* Sandbox */}
				<SummaryRow
					state={data.sandbox?.backend && data.sandbox.backend !== "none" ? "ok" : "info"}
					label={t("onboarding:summary.sandboxLabel")}
				>
					{data.sandbox?.backend && data.sandbox.backend !== "none" ? (
						<Emphasized
							k="onboarding:summary.sandboxBackend"
							values={{ backend: backendName({ id: data.sandbox.backend }) }}
						/>
					) : (
						t("onboarding:summary.noContainerRuntime")
					)}
				</SummaryRow>

				{/* Version */}
				<SummaryRow state={data.update?.available ? "warn" : "ok"} label={t("onboarding:summary.versionLabel")}>
					{data.update?.available ? (
						<>
							{t("onboarding:summary.updateAvailableLabel")}{" "}
							<ExternalLink href={data.update.release_url || "#"}>{data.update.latest_version}</ExternalLink>
						</>
					) : (
						t("onboarding:summary.latestVersion")
					)}
				</SummaryRow>

				{/* Tailscale (hidden if feature not compiled) */}
				{data.tailscale === null ? null : (
					<SummaryRow
						state={data.tailscale?.tailscale_up ? "ok" : data.tailscale?.installed ? "warn" : "info"}
						label={t("onboarding:summary.tailscaleLabel")}
					>
						{data.tailscale?.tailscale_up ? (
							t("onboarding:summary.tailscaleConnected")
						) : data.tailscale?.installed ? (
							<FactLine>
								<span>{t("onboarding:summary.tailscaleInstalledNotConnected")}</span>
								<ButtonLink variant="link" href="/settings/remote-access">
									{t("onboarding:summary.configureInSettings")}
								</ButtonLink>
							</FactLine>
						) : (
							t("onboarding:summary.tailscaleNotInstalled")
						)}
					</SummaryRow>
				)}

				{/* Voice (hidden if not enabled) */}
				{data.voiceEnabled ? (
					<SummaryRow
						state={data.voice && [...data.voice.tts, ...data.voice.stt].some(worksNow) ? "ok" : "info"}
						label={t("onboarding:summary.voiceLabel")}
					>
						{(() => {
							if (!data.voice) return <>{t("onboarding:summary.voiceUnavailable")}</>;
							const enabledStt = data.voice.stt.filter(worksNow).map((p) => p.name);
							const enabledTts = data.voice.tts.filter(worksNow).map((p) => p.name);
							if (enabledStt.length === 0 && enabledTts.length === 0)
								return <>{t("onboarding:summary.noVoiceEnabled")}</>;
							return (
								<div className="flex flex-col gap-0.5">
									{enabledStt.length > 0 ? (
										<div>
											<Emphasized k="onboarding:summary.sttProviders" values={{ providers: formatList(enabledStt) }} />
										</div>
									) : null}
									{enabledTts.length > 0 ? (
										<div>
											<Emphasized k="onboarding:summary.ttsProviders" values={{ providers: formatList(enabledTts) }} />
										</div>
									) : null}
								</div>
							);
						})()}
					</SummaryRow>
				) : null}
			</List>

			<p className="text-body text-ink-strong">
				{t("onboarding:summary.reportingForDuty", {
					emoji: data.identity?.emoji || "",
					name: agentDisplayName(data.identity?.name),
				}).trim()}
			</p>
			<StepActions onBack={onBack}>
				<Button variant="primary" size="lg" onClick={onFinish}>
					{t("onboarding:summary.startChatting")}
				</Button>
			</StepActions>
		</Step>
	);
}

// ── Main page component ─────────────────────────────────────

function OnboardingPage(): VNode {
	const [step, setStep] = useState(-1); // -1 = checking
	const [unreachable, setUnreachable] = useState(false);
	const [authNeeded, setAuthNeeded] = useState(false);
	const [authSkippable, setAuthSkippable] = useState(false);
	const [voiceAvailable] = useState(() => getGon("voice_enabled") === true);

	/** The answer says whether the security step comes first. */
	function checkStatus(): void {
		setUnreachable(false);
		fetch("/api/auth/status")
			.then((r) => {
				// A server that stores no credentials has no such route, and nothing to secure.
				if (r.status === 404) return {};
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				return r.json();
			})
			.then((auth: { setup_required?: boolean; auth_disabled?: boolean; localhost_only?: boolean }) => {
				if (auth.setup_required || (auth.auth_disabled && !auth.localhost_only)) {
					setAuthNeeded(true);
					setAuthSkippable(!auth.setup_required);
					setStep(0);
				} else {
					setAuthNeeded(false);
					ensureWsConnected();
					setStep(1);
				}
			})
			.catch((err: unknown) => {
				console.warn("[onboarding] auth status failed", err);
				setUnreachable(true);
			});
	}

	useEffect(checkStatus, []);

	if (step === -1) {
		return (
			<div ref={keepFocus} className="entry-card onboarding-card an-type-body" data-testid="onboarding-card">
				{unreachable ? <UnreachableNotice onRetry={checkStatus} /> : <Loading block />}
			</div>
		);
	}

	// Build step list dynamically based on auth + voice + import source availability
	const anyImportDetected =
		getGon("openclaw_detected") === true ||
		getGon("claude_detected") === true ||
		getGon("codex_detected") === true ||
		getGon("hermes_detected") === true;
	const allLabels = [t("onboarding:steps.security")];
	if (anyImportDetected) allLabels.push(t("onboarding:steps.import"));
	allLabels.push(t("onboarding:steps.llm"));
	if (voiceAvailable) allLabels.push(t("onboarding:steps.voice"));
	allLabels.push(
		t("onboarding:steps.skills"),
		t("onboarding:steps.remoteAccess"),
		t("onboarding:steps.channel"),
		t("onboarding:steps.identity"),
		t("onboarding:steps.summary"),
	);
	const steps = authNeeded ? allLabels : allLabels.slice(1);
	const stepIndex = authNeeded ? step : step - 1;

	// Compute dynamic step indices
	let nextIdx = 1;
	const importStep = anyImportDetected ? nextIdx++ : -1;
	const llmStep = nextIdx++;
	const voiceStep = voiceAvailable ? nextIdx++ : -1;
	const skillsStep = nextIdx++;
	const remoteAccessStep = nextIdx++;
	const channelStep = nextIdx++;
	const identityStep = nextIdx++;
	const summaryStep = nextIdx;
	const lastStep = summaryStep;

	function goNext(): void {
		if (step === lastStep) window.location.assign(lastSessionPath());
		else setStep(step + 1);
	}

	function goFinish(): void {
		window.location.assign(lastSessionPath());
	}

	function goBack(): void {
		if (authNeeded) setStep(Math.max(0, step - 1));
		else setStep(Math.max(1, step - 1));
	}

	const startedAt = getGon("started_at") as number | null;
	const version = String(getGon("version") || "").trim();

	return (
		<div ref={keepFocus} className="entry-card onboarding-card an-type-body" data-testid="onboarding-card">
			<Stepper label={t("onboarding:steps.label")} steps={steps} current={stepIndex} />
			{step === 0 && <AuthStep onNext={goNext} skippable={authSkippable} />}
			{step === importStep && <ImportStep onNext={goNext} onBack={authNeeded ? goBack : null} />}
			{step === llmStep && <ProviderStep onNext={goNext} onBack={authNeeded || anyImportDetected ? goBack : null} />}
			{step === voiceStep && <VoiceStep onNext={goNext} onBack={goBack} />}
			{step === skillsStep && <SkillsStep onNext={goNext} onBack={goBack} />}
			{step === remoteAccessStep && <RemoteAccessStep onNext={goNext} onBack={goBack} />}
			{step === channelStep && <ChannelStep onNext={goNext} onBack={goBack} />}
			{step === identityStep && <IdentityStep onNext={goNext} onBack={goBack} />}
			{step === summaryStep && <SummaryStep onBack={goBack} onFinish={goFinish} />}
			{startedAt || version ? (
				<div className="border-t border-line pt-4 text-center text-caption text-ink-muted">
					{startedAt ? (
						<span>
							<RichText
								text={t("onboarding:summary.serverStarted")}
								tags={{ time: (_, key) => <time key={key} data-epoch-ms={startedAt} /> }}
							/>
						</span>
					) : null}
					{startedAt && version ? <span> {"\u00b7"} </span> : null}
					{version ? (
						<span>
							{t("onboarding:summary.versionLabel")} {version}
						</span>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function OnboardingShell(): VNode {
	return (
		<div className="onboarding-shell">
			<EntryBrand tagline={t("onboarding:brand.tagline")} />
			<OnboardingPage />
		</div>
	);
}

// ── Page registration ───────────────────────────────────────

export function mountOnboarding(container: HTMLElement): void {
	container.className = "onboarding-page";
	render(<OnboardingShell />, container);
}
