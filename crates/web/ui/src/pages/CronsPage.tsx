// ── Crons page (Preact + Signals) ──────────────────────────

import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { Fragment, render } from "preact";
import { useEffect } from "preact/hooks";
import { fetchChannelStatus } from "../channel-utils";
import { DeletedAccountNotice, ModelAccountSelect } from "../components/AccountSelect";
import { RichText } from "../components/RichText";
import { IconButton } from "../components/ui/IconButton";
import { onEvent } from "../events";
import * as gon from "../gon";
import { refresh as refreshGon } from "../gon";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { updateNavCount } from "../nav-counts";
import { connected } from "../signals";
import { models as modelsSig } from "../stores/model-store";
import { ComboSelect, ConfirmDialog, Modal, requestConfirm } from "../ui";

// ── Types ────────────────────────────────────────────────────

interface CronJob {
	id: string;
	name: string;
	enabled: boolean;
	system?: boolean;
	schedule: CronSchedule;
	payload: CronPayload;
	/** Name of the job's account when it was deleted. */
	accountRemovedLabel?: string | null;
	sessionTarget?: string;
	deleteAfterRun?: boolean;
	state?: { lastStatus?: string; nextRunAtMs?: number };
	sandbox?: { enabled?: boolean; image?: string };
}

interface CronSchedule {
	kind: string;
	expr?: string;
	tz?: string;
	at_ms?: number;
	every_ms?: number;
}

interface CronPayload {
	kind: string;
	text?: string;
	message?: string;
	model?: string;
	accountId?: string | null;
	deliver?: boolean;
	channel?: string;
	to?: string;
}

interface CronStatusInfo {
	running: boolean;
	jobCount: number;
	enabledCount: number;
	nextRunAtMs?: number;
}

interface HeartbeatConfig {
	enabled?: boolean;
	every?: string;
	model?: string | null;
	/** Slug of the model's account; absent is Automatic. */
	account?: string | null;
	prompt?: string | null;
	ack_max_chars?: number;
	deliver?: boolean;
	channel?: string | null;
	to?: string | null;
	active_hours?: { start?: string; end?: string; timezone?: string };
	sandbox_enabled?: boolean;
	sandbox_image?: string | null;
}

interface HeartbeatStatusInfo {
	promptSource?: string;
	job?: CronJob;
}

interface CronRun {
	startedAtMs: number;
	status: string;
	durationMs: number;
	error?: string;
	inputTokens?: number;
	outputTokens?: number;
}

interface RunsHistory {
	jobId: string;
	jobName: string;
	runs: CronRun[] | null;
}

interface SandboxImage {
	tag: string;
}

interface ChannelAccount {
	account_id: string;
	name?: string;
	status: string;
}

// ── Signals ──────────────────────────────────────────────────

const initialCrons = (gon.get("crons") as CronJob[] | null) || [];
const cronJobs = signal<CronJob[]>(initialCrons);
const cronStatus = signal<CronStatusInfo | null>(gon.get("cron_status") as CronStatusInfo | null);
if (initialCrons.length) updateNavCount("crons", initialCrons.filter((j) => j.enabled).length);
const runsHistory = signal<RunsHistory | null>(null);
const showModal = signal(false);
const editingJob = signal<CronJob | null>(null);
const activeSection = signal<"jobs" | "heartbeat">("jobs");
let _cronsContainer: HTMLElement | null = null;

// Heartbeat state
const heartbeatStatus = signal<HeartbeatStatusInfo | null>(null);
const heartbeatRuns = signal<CronRun[] | null>((gon.get("heartbeat_runs") as CronRun[] | null) || []);
const heartbeatSaving = signal(false);
const heartbeatRunning = signal(false);
const heartbeatConfig = signal<HeartbeatConfig>((gon.get("heartbeat_config") as HeartbeatConfig | null) || {});
const sandboxImages = signal<SandboxImage[]>([]);
const channelAccounts = signal<ChannelAccount[]>([]);
const heartbeatModel = signal((gon.get("heartbeat_config") as HeartbeatConfig | null)?.model || "");
const heartbeatAccount = signal((gon.get("heartbeat_config") as HeartbeatConfig | null)?.account || "");
const heartbeatSandboxImage = signal((gon.get("heartbeat_config") as HeartbeatConfig | null)?.sandbox_image || "");

function loadSandboxImages(): void {
	fetch("/api/images/cached")
		.then((r) => r.json())
		.then((d) => {
			sandboxImages.value = d?.images || [];
		})
		.catch(() => {
			/* optional */
		});
}
function loadChannelAccounts(): void {
	fetchChannelStatus().then((res: unknown) => {
		const r = res as { ok?: boolean; payload?: { channels?: ChannelAccount[] } } | null;
		if (r?.ok) channelAccounts.value = (r.payload?.channels || []).filter((c) => c.status === "connected");
	});
}
function loadHeartbeatStatus(): void {
	sendRpc("heartbeat.status", {}).then((res) => {
		if (res?.ok) heartbeatStatus.value = res.payload as HeartbeatStatusInfo;
	});
}
function findHeartbeatJob(): CronJob | null {
	return cronJobs.value.find((j) => j.name === "__heartbeat__") || (heartbeatStatus.value?.job as CronJob) || null;
}
/** Only `cron.list` says that the heartbeat's account was deleted. */
function heartbeatDeletedAccount(): string {
	return cronJobs.value.find((job) => job.name === "__heartbeat__")?.accountRemovedLabel || "";
}
/** The form's account; a deleted one counts as Automatic, so saving clears it. */
function chosenHeartbeatAccount(): string {
	const account = heartbeatAccount.value;
	return heartbeatDeletedAccount() && account === (heartbeatConfig.value.account || "") ? "" : account;
}
function loadHeartbeatRuns(): void {
	if (!findHeartbeatJob()) {
		heartbeatRuns.value = heartbeatRuns.value || [];
		return;
	}
	heartbeatRuns.value = null;
	sendRpc("heartbeat.runs", { limit: 10 }).then((res) => {
		heartbeatRuns.value = res?.ok ? (res.payload as CronRun[]) || [] : [];
	});
}
function heartbeatRunBlockedReason(cfg: HeartbeatConfig, promptSource: string, job: CronJob | null): string | null {
	if (cfg.enabled === false) return t("crons:status.hbDisabled");
	if (promptSource === "default") return t("crons:status.hbNoPrompt");
	if (!job) return t("crons:status.hbNoJob");
	return null;
}
function loadStatus(): void {
	sendRpc("cron.status", {}).then((res) => {
		if (res?.ok) cronStatus.value = res.payload as CronStatusInfo;
	});
}
function loadJobs(): void {
	sendRpc("cron.list", {}).then((res) => {
		if (res?.ok) {
			cronJobs.value = (res.payload as CronJob[]) || [];
			updateNavCount("crons", cronJobs.value.filter((j) => j.enabled).length);
		}
	});
}

function formatSchedule(sched: CronSchedule): string {
	if (sched.kind === "at") return t("crons:status.at", { date: new Date(sched.at_ms!).toLocaleString() });
	if (sched.kind === "every") {
		const ms = sched.every_ms!;
		if (ms >= 3600000) return t("crons:status.everyH", { value: ms / 3600000 });
		if (ms >= 60000) return t("crons:status.everyM", { value: ms / 60000 });
		return t("crons:status.everyS", { value: ms / 1000 });
	}
	if (sched.kind === "cron") return sched.expr! + (sched.tz ? ` (${sched.tz})` : "");
	return JSON.stringify(sched);
}

function formatTokens(n: number | null | undefined): string | null {
	if (n == null) return null;
	if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
	return String(n);
}

function TokenBadge({ run }: { run: CronRun }): VNode | null {
	if (run.inputTokens == null && run.outputTokens == null) return null;
	const parts: string[] = [];
	if (run.inputTokens != null) parts.push(`${formatTokens(run.inputTokens)} in`);
	if (run.outputTokens != null) parts.push(`${formatTokens(run.outputTokens)} out`);
	return <span className="text-xs text-[var(--muted)] font-mono">{parts.join(" / ")}</span>;
}

function HeartbeatRunsList({ runs }: { runs: CronRun[] | null }): VNode {
	if (runs === null) return <div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div>;
	if (runs.length === 0) return <div className="text-xs text-[var(--muted)]">{t("crons:heartbeat.noRunsYet")}</div>;
	return (
		<div className="flex flex-col">
			{runs.map((run) => (
				<div
					key={run.startedAtMs}
					className="flex items-center gap-3 py-2 border-b border-[var(--border)]"
					style={{ minHeight: "36px" }}
				>
					<span className={`status-dot ${run.status === "ok" ? "connected" : ""}`} />
					<span className={`cron-badge ${run.status}`}>{run.status}</span>
					<span className="text-xs text-[var(--muted)] font-mono">
						{t("crons:jobs.durationMs", { ms: run.durationMs })}
					</span>
					<TokenBadge run={run} />
					{run.error && <span className="text-xs text-[var(--error)] truncate">{run.error}</span>}
					<span className="flex-1" />
					<span className="text-xs text-[var(--muted)]">
						<time data-epoch-ms={run.startedAtMs}>{new Date(run.startedAtMs).toISOString()}</time>
					</span>
				</div>
			))}
		</div>
	);
}

function HeartbeatJobStatus({ job }: { job: CronJob | null }): VNode | null {
	if (!job) return null;
	const statusDotClass = job.enabled ? "connected" : "";
	return (
		<div className="info-bar" style={{ marginTop: "16px", marginBottom: "16px" }}>
			<span className="info-field">
				<span className={`status-dot ${statusDotClass}`} />
				<span className="info-label">{job.enabled ? t("crons:jobs.headerEnabled") : t("common:status.disabled")}</span>
			</span>
			{job.state?.lastStatus && (
				<span className="info-field">
					<span className="info-label">{t("crons:heartbeat.lastLabel")}</span>
					<span className={`cron-badge ${job.state.lastStatus}`}>{job.state.lastStatus}</span>
				</span>
			)}
			{job.state?.nextRunAtMs && (
				<span className="info-field">
					<span className="info-label">{t("crons:heartbeat.nextLabel")}</span>
					<span className="info-value">
						<time data-epoch-ms={job.state.nextRunAtMs}>{new Date(job.state.nextRunAtMs).toLocaleString()}</time>
					</span>
				</span>
			)}
		</div>
	);
}

function defaultModelPlaceholder(): string {
	if (!modelsSig.value.length) return "(server default)";
	const m = modelsSig.value[0] as unknown as { displayName?: string; id: string };
	return `(default: ${m.displayName || m.id})`;
}

const systemTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
function cronTimezoneHelpText(): string {
	return systemTimezone ? t("crons:status.tzHelp", { tz: systemTimezone }) : t("crons:status.tzHelpGeneric");
}

// heartbeat.update merges its payload onto the config already in effect, so a
// key that is absent means "leave this alone". JSON.stringify drops undefined
// properties, so an emptied optional field has to go out as an explicit null to
// clear it.
function collectHeartbeatForm(form: Element): HeartbeatConfig {
	return {
		enabled: (form.querySelector("[data-hb=enabled]") as HTMLInputElement).checked,
		every: (form.querySelector("[data-hb=every]") as HTMLInputElement).value.trim() || "30m",
		model: heartbeatModel.value || null,
		account: chosenHeartbeatAccount() || null,
		prompt: (form.querySelector("[data-hb=prompt]") as HTMLTextAreaElement).value.trim() || null,
		ack_max_chars: parseInt((form.querySelector("[data-hb=ackMax]") as HTMLInputElement).value, 10) || 300,
		deliver: (form.querySelector("[data-hb=deliver]") as HTMLInputElement).checked,
		channel: (form.querySelector("[data-hb=channel]") as HTMLInputElement).value.trim() || null,
		to: (form.querySelector("[data-hb=to]") as HTMLInputElement).value.trim() || null,
		active_hours: {
			start: (form.querySelector("[data-hb=ahStart]") as HTMLInputElement).value.trim() || "08:00",
			end: (form.querySelector("[data-hb=ahEnd]") as HTMLInputElement).value.trim() || "24:00",
			timezone: (form.querySelector("[data-hb=ahTz]") as HTMLSelectElement).value.trim() || "local",
		},
		sandbox_enabled: (form.querySelector("[data-hb=sandboxEnabled]") as HTMLInputElement).checked,
		sandbox_image: heartbeatSandboxImage.value || null,
	};
}

function HeartbeatSection(): VNode {
	const cfg = heartbeatConfig.value;
	const saving = heartbeatSaving.value;
	const promptSource = heartbeatStatus.value?.promptSource || "default";
	const job = findHeartbeatJob();
	const runBlockedReason = heartbeatRunBlockedReason(cfg, promptSource, job);

	function onSave(e: Event): void {
		e.preventDefault();
		const updated = collectHeartbeatForm((e.target as HTMLElement).closest(".heartbeat-form")!);
		heartbeatSaving.value = true;
		sendRpc("heartbeat.update", updated).then((res) => {
			heartbeatSaving.value = false;
			if (res?.ok) {
				heartbeatConfig.value = updated;
				heartbeatModel.value = updated.model || "";
				heartbeatAccount.value = updated.account || "";
				heartbeatSandboxImage.value = updated.sandbox_image || "";
				refreshGon();
				loadHeartbeatStatus();
				loadJobs();
				loadStatus();
			}
		});
	}

	function onRunNow(): void {
		if (runBlockedReason) return;
		heartbeatRunning.value = true;
		sendRpc("heartbeat.run", {}).then(() => {
			heartbeatRunning.value = false;
			loadHeartbeatStatus();
			loadHeartbeatRuns();
			loadJobs();
			loadStatus();
		});
	}

	function onToggleEnabled(e: Event): void {
		const newEnabled = (e.target as HTMLInputElement).checked;
		const updated = { ...cfg, enabled: newEnabled };
		sendRpc("heartbeat.update", updated).then((res) => {
			if (res?.ok) {
				heartbeatConfig.value = updated;
				refreshGon();
				loadHeartbeatStatus();
				loadJobs();
				loadStatus();
			}
		});
	}

	const running = heartbeatRunning.value;
	const runNowDisabled = running || !!runBlockedReason;
	const promptSourceText =
		promptSource === "config"
			? "config custom prompt"
			: promptSource === "heartbeat_md"
				? "HEARTBEAT.md"
				: "none (heartbeat inactive)";

	return (
		<div className="heartbeat-form" style={{ maxWidth: "600px" }}>
			<div className="flex items-center justify-between mb-2">
				<div className="flex items-center gap-3">
					<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("crons:sidebar.heartbeat")}</h2>
					<label className="cron-toggle">
						<input data-hb="enabled" type="checkbox" checked={cfg.enabled !== false} onChange={onToggleEnabled} />
						<span className="cron-slider" />
					</label>
					<span className="text-xs text-[var(--muted)]">{t("crons:heartbeat.enable")}</span>
				</div>
				<button
					className="provider-btn provider-btn-secondary"
					onClick={onRunNow}
					disabled={runNowDisabled}
					title={runBlockedReason || undefined}
				>
					{running ? t("crons:heartbeat.running") : t("crons:heartbeat.runNow")}
				</button>
			</div>
			<p className="text-sm text-[var(--muted)] mb-4">{t("crons:heartbeat.description")}</p>
			{runBlockedReason && (
				<div className="alert-info-text max-w-form mb-4">
					<span className="alert-label-info">{t("crons:heartbeat.inactiveLabel")}</span> {runBlockedReason}
				</div>
			)}
			<HeartbeatJobStatus job={job} />

			{/* Schedule */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:heartbeat.scheduleTitle")}</h3>
				<div className="grid gap-4" style={{ gridTemplateColumns: "1fr 1fr" }}>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.intervalLabel")}</label>
						<input data-hb="every" className="provider-key-input" placeholder="30m" value={cfg.every || "30m"} />
					</div>
					<div className="flex flex-col gap-1">
						<label className="block text-xs text-[var(--muted)]">{t("crons:heartbeat.modelLabel")}</label>
						<ModelAccountSelect
							models={modelsSig.value}
							model={heartbeatModel.value}
							account={chosenHeartbeatAccount()}
							deletedAccount={heartbeatDeletedAccount()}
							onChange={(model, account) => {
								heartbeatModel.value = model;
								heartbeatAccount.value = account;
							}}
							placeholder={defaultModelPlaceholder()}
							accountFieldId="heartbeatAccount"
							valueKind="slug"
						/>
					</div>
				</div>
			</div>

			{/* Prompt */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:heartbeat.promptTitle")}</h3>
				<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.customPromptLabel")}</label>
				<textarea
					data-hb="prompt"
					className="provider-key-input textarea-sm"
					placeholder={t("crons:heartbeat.customPromptPlaceholder")}
				>
					{cfg.prompt || ""}
				</textarea>
				<p className="text-xs text-[var(--muted)] mt-2">
					<RichText text={t("crons:heartbeat.customPromptHintRich")} />
				</p>
				<p className="text-xs text-[var(--muted)] mt-1">
					{t("crons:heartbeat.promptSourceLabel")} <span className="text-[var(--text)]">{promptSourceText}</span>
				</p>
				<div className="grid gap-4 mt-3" style={{ gridTemplateColumns: "1fr" }}>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">
							{t("crons:heartbeat.maxResponseCharsLabel")}
						</label>
						<input
							data-hb="ackMax"
							className="provider-key-input"
							type="number"
							min="50"
							value={cfg.ack_max_chars || 300}
						/>
					</div>
				</div>
			</div>

			{/* Delivery */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:jobs.delivery")}</h3>
				<p className="text-xs text-[var(--muted)] mb-3">{t("crons:heartbeat.deliveryHint")}</p>
				<div className="flex items-center gap-3 mb-3">
					<label className="cron-toggle">
						<input data-hb="deliver" type="checkbox" checked={cfg.deliver === true} />
						<span className="cron-slider" />
					</label>
					<span className="text-sm text-[var(--text)]">{t("crons:heartbeat.deliverToChannel")}</span>
				</div>
				<div className="grid gap-4" style={{ gridTemplateColumns: "1fr 1fr" }}>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:jobs.channelAccount")}</label>
						<input data-hb="channel" className="provider-key-input" placeholder="my-bot" value={cfg.channel || ""} />
					</div>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:jobs.chatId")}</label>
						<input data-hb="to" className="provider-key-input" placeholder="123456789" value={cfg.to || ""} />
					</div>
				</div>
				<p className="text-xs text-[var(--muted)] mt-2">{t("crons:heartbeat.deliveryRequired")}</p>
			</div>

			{/* Active Hours */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:heartbeat.activeHoursTitle")}</h3>
				<p className="text-xs text-[var(--muted)] mb-3">{t("crons:heartbeat.activeHoursDescription")}</p>
				<div className="grid gap-4" style={{ gridTemplateColumns: "1fr 1fr" }}>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.startLabel")}</label>
						<input
							data-hb="ahStart"
							type="time"
							className="provider-key-input"
							value={cfg.active_hours?.start || "08:00"}
						/>
					</div>
					<div>
						<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.endLabel")}</label>
						<input
							data-hb="ahEnd"
							type="time"
							className="provider-key-input"
							value={cfg.active_hours?.end === "24:00" ? "23:59" : cfg.active_hours?.end || "23:59"}
						/>
					</div>
				</div>
				<div className="mt-3">
					<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.timezoneLabel")}</label>
					<select data-hb="ahTz" className="provider-key-input">
						<option value="local" selected={!cfg.active_hours?.timezone || cfg.active_hours?.timezone === "local"}>
							{t("crons:heartbeat.timezoneLocal", { tz: systemTimezone })}
						</option>
						<option value="UTC" selected={cfg.active_hours?.timezone === "UTC"}>
							UTC
						</option>
						<option value="America/New_York" selected={cfg.active_hours?.timezone === "America/New_York"}>
							America/New_York (EST/EDT)
						</option>
						<option value="America/Chicago" selected={cfg.active_hours?.timezone === "America/Chicago"}>
							America/Chicago (CST/CDT)
						</option>
						<option value="America/Denver" selected={cfg.active_hours?.timezone === "America/Denver"}>
							America/Denver (MST/MDT)
						</option>
						<option value="America/Los_Angeles" selected={cfg.active_hours?.timezone === "America/Los_Angeles"}>
							America/Los_Angeles (PST/PDT)
						</option>
						<option value="Europe/London" selected={cfg.active_hours?.timezone === "Europe/London"}>
							Europe/London (GMT/BST)
						</option>
						<option value="Europe/Paris" selected={cfg.active_hours?.timezone === "Europe/Paris"}>
							Europe/Paris (CET/CEST)
						</option>
						<option value="Europe/Berlin" selected={cfg.active_hours?.timezone === "Europe/Berlin"}>
							Europe/Berlin (CET/CEST)
						</option>
						<option value="Asia/Tokyo" selected={cfg.active_hours?.timezone === "Asia/Tokyo"}>
							Asia/Tokyo (JST)
						</option>
						<option value="Asia/Shanghai" selected={cfg.active_hours?.timezone === "Asia/Shanghai"}>
							Asia/Shanghai (CST)
						</option>
						<option value="Asia/Singapore" selected={cfg.active_hours?.timezone === "Asia/Singapore"}>
							Asia/Singapore (SGT)
						</option>
						<option value="Australia/Sydney" selected={cfg.active_hours?.timezone === "Australia/Sydney"}>
							Australia/Sydney (AEST/AEDT)
						</option>
					</select>
				</div>
			</div>

			{/* Sandbox */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:heartbeat.sandboxTitle")}</h3>
				<p className="text-xs text-[var(--muted)] mb-3">{t("crons:heartbeat.sandboxDescription")}</p>
				<div className="flex items-center gap-3 mb-3">
					<label className="cron-toggle">
						<input data-hb="sandboxEnabled" type="checkbox" checked={cfg.sandbox_enabled !== false} />
						<span className="cron-slider" />
					</label>
					<span className="text-sm text-[var(--text)]">{t("crons:heartbeat.enableSandbox")}</span>
				</div>
				<div>
					<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:heartbeat.sandboxImageLabel")}</label>
					<ComboSelect
						options={sandboxImages.value.map((img) => ({ value: img.tag, label: img.tag }))}
						value={heartbeatSandboxImage.value}
						onChange={(v: string) => {
							heartbeatSandboxImage.value = v;
						}}
						placeholder={t("crons:heartbeat.sandboxImagePlaceholder")}
						searchPlaceholder={t("crons:heartbeat.sandboxSearchPlaceholder")}
					/>
				</div>
			</div>

			{/* Recent Runs */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("crons:heartbeat.recentRunsTitle")}</h3>
				<HeartbeatRunsList runs={heartbeatRuns.value} />
			</div>

			{/* Save */}
			<div style={{ marginTop: "24px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
				<button className="provider-btn" onClick={onSave} disabled={saving}>
					{saving ? t("common:actions.saving") : t("common:actions.save")}
				</button>
			</div>
		</div>
	);
}

// ── Cron Jobs ────────────────────────────────────────────────

function StatusBar(): VNode {
	const s = cronStatus.value;
	if (!s) return <div className="cron-status-bar">{t("common:status.loading")}</div>;
	const parts = [
		s.running ? t("crons:status.running") : t("crons:status.stopped"),
		t("crons:status.jobs", { count: s.jobCount }),
		t("crons:status.enabled", { count: s.enabledCount }),
	];
	if (s.nextRunAtMs) parts.push(t("crons:status.next", { date: new Date(s.nextRunAtMs).toLocaleString() }));
	return <div className="cron-status-bar">{parts.join(" \u2022 ")}</div>;
}

function CronJobRow({ job }: { job: CronJob }): VNode {
	const modelLabel = job.payload?.kind === "agentTurn" ? job.payload.model || "default" : "\u2014";
	const deliveryLabel = job.payload?.deliver && job.payload?.channel ? `\u2192 ${job.payload.channel}` : null;
	const executionLabel =
		job.sandbox?.enabled === false
			? "host"
			: job.sandbox?.image
				? `sandbox (${job.sandbox.image})`
				: "sandbox (default)";
	function onToggle(e: Event): void {
		sendRpc("cron.update", { id: job.id, patch: { enabled: (e.target as HTMLInputElement).checked } }).then(() => {
			loadJobs();
			loadStatus();
		});
	}
	function onRun(): void {
		sendRpc("cron.run", { id: job.id, force: true }).then(() => {
			loadJobs();
			loadStatus();
		});
	}
	function onDelete(): void {
		requestConfirm(t("crons:status.deleteConfirm", { name: job.name })).then((yes) => {
			if (yes)
				sendRpc("cron.remove", { id: job.id }).then(() => {
					loadJobs();
					loadStatus();
				});
		});
	}
	function onHistory(): void {
		runsHistory.value = { jobId: job.id, jobName: job.name, runs: null };
		sendRpc("cron.runs", { id: job.id }).then((res) => {
			if (res?.ok) runsHistory.value = { jobId: job.id, jobName: job.name, runs: (res.payload as CronRun[]) || [] };
		});
	}

	return (
		<tr className={job.accountRemovedLabel ? "[&>td]:border-b-0!" : ""}>
			<td>{job.name}</td>
			<td className="cron-mono">{formatSchedule(job.schedule)}</td>
			<td className="cron-mono">{modelLabel}</td>
			<td className="cron-mono">{deliveryLabel ? <span className="text-xs">{deliveryLabel}</span> : "\u2014"}</td>
			<td className="cron-mono">{executionLabel}</td>
			<td className="cron-mono">
				{job.state?.nextRunAtMs ? (
					<time data-epoch-ms={job.state.nextRunAtMs}>{new Date(job.state.nextRunAtMs).toISOString()}</time>
				) : (
					"\u2014"
				)}
			</td>
			<td>
				{job.state?.lastStatus ? (
					<span className={`cron-badge ${job.state.lastStatus}`}>{job.state.lastStatus}</span>
				) : (
					"\u2014"
				)}
			</td>
			<td className="cron-actions">
				<IconButton
					icon="edit"
					label={t("crons:jobs.edit")}
					onClick={() => {
						editingJob.value = job;
						showModal.value = true;
					}}
				/>
				<IconButton icon="play" label={t("crons:jobs.run")} onClick={onRun} />
				<IconButton icon="clock" label={t("crons:jobs.history")} onClick={onHistory} />
				<IconButton icon="trash" tone="danger" label={t("common:actions.delete")} onClick={onDelete} />
			</td>
			<td>
				<label className="cron-toggle">
					<input type="checkbox" checked={job.enabled} onChange={onToggle} />
					<span className="cron-slider" />
				</label>
			</td>
		</tr>
	);
}

function CronJobTable(): VNode {
	const jobs = cronJobs.value.filter((j) => !j.system);
	if (jobs.length === 0) return <div className="text-sm text-[var(--muted)]">{t("crons:jobs.noCronJobs")}</div>;
	return (
		<table className="cron-table">
			<thead>
				<tr>
					<th>{t("crons:jobs.headerName")}</th>
					<th>{t("crons:heartbeat.scheduleTitle")}</th>
					<th>{t("crons:heartbeat.modelLabel")}</th>
					<th>{t("crons:jobs.delivery")}</th>
					<th>{t("crons:jobs.execution")}</th>
					<th>{t("crons:jobs.headerNextRun")}</th>
					<th>{t("crons:jobs.headerLastStatus")}</th>
					<th>{t("crons:jobs.headerActions")}</th>
					<th>{t("crons:jobs.headerEnabled")}</th>
				</tr>
			</thead>
			<tbody>
				{jobs.map((job) => (
					<Fragment key={job.id}>
						<CronJobRow job={job} />
						{job.accountRemovedLabel ? (
							<tr>
								<td colSpan={9} className="pt-0!">
									{/* The table scrolls sideways on a phone; the notice stays in view. */}
									<div className="sticky left-2.5 w-fit max-w-[calc(100vw-3.5rem)]">
										<DeletedAccountNotice name={job.accountRemovedLabel} />
									</div>
								</td>
							</tr>
						) : null}
					</Fragment>
				))}
			</tbody>
		</table>
	);
}

function RunHistoryPanel(): VNode | null {
	const h = runsHistory.value;
	if (!h) return null;
	return (
		<div className="mb-md">
			<div className="flex items-center justify-between mb-md">
				<span className="text-sm font-medium text-[var(--text-strong)]">
					{t("crons:jobs.runHistoryTitle", { name: h.jobName })}
				</span>
				<button
					className="text-xs text-[var(--muted)] cursor-pointer bg-transparent border-none hover:text-[var(--text)]"
					onClick={() => {
						runsHistory.value = null;
					}}
				>
					{t("crons:jobs.close")}
				</button>
			</div>
			{h.runs === null && <div className="text-sm text-[var(--muted)]">{t("common:status.loading")}</div>}
			{h.runs !== null && h.runs.length === 0 && (
				<div className="text-xs text-[var(--muted)]">{t("crons:heartbeat.noRunsYet")}</div>
			)}
			{h.runs?.map((run) => (
				<div className="cron-run-item" key={run.startedAtMs}>
					<span className="text-xs text-[var(--muted)]">
						<time data-epoch-ms={run.startedAtMs}>{new Date(run.startedAtMs).toISOString()}</time>
					</span>
					<span className={`cron-badge ${run.status}`}>{run.status}</span>
					<span className="text-xs text-[var(--muted)]">{t("crons:jobs.durationMs", { ms: run.durationMs })}</span>
					<TokenBadge run={run} />
					{run.error && <span className="text-xs text-[var(--error)]">{run.error}</span>}
				</div>
			))}
		</div>
	);
}

function parseScheduleFromForm(
	kind: string,
	signals: Record<string, string>,
): { schedule?: CronSchedule; error?: string } {
	if (kind === "at") {
		const ts = new Date(signals.schedAtTimestamp).getTime();
		if (Number.isNaN(ts)) return { error: "at" };
		return { schedule: { kind: "at", at_ms: ts } };
	}
	if (kind === "every") {
		const secs = parseInt(signals.schedEverySecs, 10);
		if (Number.isNaN(secs) || secs <= 0) return { error: "every" };
		return { schedule: { kind: "every", every_ms: secs * 1000 } };
	}
	const expr = signals.schedCronExpr.trim();
	if (!expr) return { error: "cron" };
	const schedule: CronSchedule = { kind: "cron", expr };
	const tz = signals.schedCronTz.trim();
	if (tz) schedule.tz = tz;
	return { schedule };
}

function CronModal(): VNode {
	const isEdit = !!editingJob.value;
	const job = editingJob.value;
	const saving = useSignal(false);
	const schedKind = useSignal("cron");
	const errorField = useSignal<string | null>(null);
	const jobModel = useSignal("");
	const jobAccount = useSignal("");
	const jobSandboxImage = useSignal("");
	const jobName = useSignal("");
	const payloadKind = useSignal("systemEvent");
	const sessionTarget = useSignal("main");
	const messageText = useSignal("");
	const executionTarget = useSignal("sandbox");
	const deleteAfterRun = useSignal(false);
	const jobEnabled = useSignal(true);
	const deliverToChannel = useSignal(false);
	const deliverChannel = useSignal("");
	const deliverTo = useSignal("");
	const schedCronExpr = useSignal("");
	const schedCronTz = useSignal("");
	const schedEverySecs = useSignal("");
	const schedAtTimestamp = useSignal("");

	useEffect(() => {
		if (editingJob.value) {
			const j = editingJob.value;
			saving.value = false;
			errorField.value = null;
			schedKind.value = j.schedule.kind;
			jobModel.value = j.payload.kind === "agentTurn" ? j.payload.model || "" : "";
			// A deleted account counts as Automatic, so saving clears it.
			jobAccount.value = j.payload.kind === "agentTurn" && !j.accountRemovedLabel ? j.payload.accountId || "" : "";
			jobSandboxImage.value = j.sandbox?.image || "";
			jobName.value = j.name;
			payloadKind.value = j.payload.kind;
			sessionTarget.value = j.sessionTarget || "main";
			messageText.value = j.payload.text || j.payload.message || "";
			executionTarget.value = j.sandbox?.enabled === false ? "host" : "sandbox";
			deleteAfterRun.value = !!j.deleteAfterRun;
			jobEnabled.value = j.enabled;
			deliverToChannel.value = j.payload?.deliver === true;
			deliverChannel.value = j.payload?.channel || "";
			deliverTo.value = j.payload?.to || "";
			schedCronExpr.value = j.schedule.kind === "cron" ? j.schedule.expr || "" : "";
			schedCronTz.value = j.schedule.kind === "cron" ? j.schedule.tz || "" : "";
			schedEverySecs.value = j.schedule.kind === "every" ? String(Math.round(j.schedule.every_ms! / 1000)) : "";
			schedAtTimestamp.value = j.schedule.kind === "at" ? new Date(j.schedule.at_ms!).toISOString().slice(0, 16) : "";
		} else {
			saving.value = false;
			errorField.value = null;
			schedKind.value = "cron";
			jobModel.value = "";
			jobAccount.value = "";
			jobSandboxImage.value = "";
			jobName.value = "";
			payloadKind.value = "systemEvent";
			sessionTarget.value = "main";
			messageText.value = "";
			executionTarget.value = "sandbox";
			deleteAfterRun.value = false;
			jobEnabled.value = true;
			deliverToChannel.value = false;
			deliverChannel.value = "";
			deliverTo.value = "";
			schedCronExpr.value = "";
			schedCronTz.value = "";
			schedEverySecs.value = "";
			schedAtTimestamp.value = "";
		}
	}, [editingJob.value]);

	function onSave(e: Event): void {
		e.preventDefault();
		const name = jobName.value.trim();
		if (!name) {
			errorField.value = "name";
			return;
		}
		const parsed = parseScheduleFromForm(schedKind.value, {
			schedCronExpr: schedCronExpr.value,
			schedCronTz: schedCronTz.value,
			schedEverySecs: schedEverySecs.value,
			schedAtTimestamp: schedAtTimestamp.value,
		});
		if (parsed.error) {
			errorField.value = parsed.error;
			return;
		}
		const msgText = messageText.value.trim();
		if (!msgText) {
			errorField.value = "message";
			return;
		}
		const pk = payloadKind.value;
		const payload: Record<string, unknown> =
			pk === "systemEvent"
				? { kind: "systemEvent", text: msgText }
				: {
						kind: "agentTurn",
						message: msgText,
						deliver: deliverToChannel.value,
						...(deliverToChannel.value && deliverChannel.value ? { channel: deliverChannel.value } : {}),
						...(deliverToChannel.value && deliverTo.value.trim() ? { to: deliverTo.value.trim() } : {}),
					};
		if (pk === "agentTurn" && jobModel.value) {
			payload.model = jobModel.value;
			payload.accountId = jobAccount.value || null;
		}
		const sandboxEnabled = executionTarget.value === "sandbox";
		const fields = {
			name,
			schedule: parsed.schedule,
			payload,
			sessionTarget: sessionTarget.value,
			deleteAfterRun: deleteAfterRun.value,
			enabled: jobEnabled.value,
			sandbox: { enabled: sandboxEnabled, image: sandboxEnabled ? jobSandboxImage.value || null : null },
		};
		saving.value = true;
		const rpcMethod = isEdit ? "cron.update" : "cron.add";
		const rpcParams = isEdit ? { id: job?.id, patch: fields } : fields;
		sendRpc(rpcMethod, rpcParams).then((res) => {
			saving.value = false;
			if (res?.ok) {
				showModal.value = false;
				editingJob.value = null;
				loadJobs();
				loadStatus();
			}
		});
	}

	function schedParams(): VNode {
		if (schedKind.value === "at")
			return (
				<input
					data-field="at"
					className={`provider-key-input ${errorField.value === "at" ? "field-error" : ""}`}
					type="datetime-local"
					value={schedAtTimestamp.value}
					onInput={(e) => {
						schedAtTimestamp.value = (e.target as HTMLInputElement).value;
					}}
				/>
			);
		if (schedKind.value === "every")
			return (
				<input
					data-field="every"
					className={`provider-key-input ${errorField.value === "every" ? "field-error" : ""}`}
					type="number"
					placeholder={t("crons:modal.everyPlaceholder")}
					min="1"
					value={schedEverySecs.value}
					onInput={(e) => {
						schedEverySecs.value = (e.target as HTMLInputElement).value;
					}}
				/>
			);
		return (
			<>
				<input
					data-field="cron"
					className={`provider-key-input ${errorField.value === "cron" ? "field-error" : ""}`}
					placeholder="*/5 * * * *"
					value={schedCronExpr.value}
					onInput={(e) => {
						schedCronExpr.value = (e.target as HTMLInputElement).value;
					}}
				/>
				<input
					data-field="tz"
					className="provider-key-input"
					placeholder={t("crons:modal.timezonePlaceholder")}
					value={schedCronTz.value}
					onInput={(e) => {
						schedCronTz.value = (e.target as HTMLInputElement).value;
					}}
				/>
				<p className="text-xs text-[var(--muted)] mt-1">{cronTimezoneHelpText()}</p>
			</>
		);
	}

	return (
		<Modal
			show={showModal.value}
			onClose={() => {
				showModal.value = false;
				editingJob.value = null;
			}}
			title={isEdit ? t("crons:modal.editJobTitle") : t("crons:modal.addJobTitle")}
		>
			<div className="provider-key-form">
				<label className="text-xs text-[var(--muted)]">{t("crons:jobs.headerName")}</label>
				<input
					data-field="name"
					className={`provider-key-input ${errorField.value === "name" ? "field-error" : ""}`}
					placeholder={t("crons:modal.namePlaceholder")}
					value={jobName.value}
					onInput={(e) => {
						jobName.value = (e.target as HTMLInputElement).value;
					}}
				/>
				<label className="text-xs text-[var(--muted)]">{t("crons:modal.scheduleTypeLabel")}</label>
				<select
					data-field="schedKind"
					className="provider-key-input"
					value={schedKind.value}
					onChange={(e) => {
						schedKind.value = (e.target as HTMLSelectElement).value;
					}}
				>
					<option value="at">{t("crons:jobs.runOnce")}</option>
					<option value="every">{t("crons:modal.scheduleEveryOption")}</option>
					<option value="cron">{t("crons:modal.scheduleCronOption")}</option>
				</select>
				{schedParams()}
				<label className="text-xs text-[var(--muted)]">{t("crons:modal.payloadTypeLabel")}</label>
				<select
					data-field="payloadKind"
					className="provider-key-input"
					value={payloadKind.value}
					onChange={(e) => {
						payloadKind.value = (e.target as HTMLSelectElement).value;
						sessionTarget.value = (e.target as HTMLSelectElement).value === "systemEvent" ? "main" : "isolated";
					}}
				>
					<option value="systemEvent">{t("crons:modal.systemEventOption")}</option>
					<option value="agentTurn">{t("crons:modal.agentTurnOption")}</option>
				</select>
				<p className="text-xs text-[var(--muted)] mt-1">
					{payloadKind.value === "agentTurn" ? t("crons:jobs.agentTurnHint") : t("crons:jobs.systemEventHint")}
				</p>
				<label className="text-xs text-[var(--muted)]">{t("crons:modal.messageLabel")}</label>
				<textarea
					data-field="message"
					className={`provider-key-input textarea-sm ${errorField.value === "message" ? "field-error" : ""}`}
					placeholder={
						payloadKind.value === "agentTurn" ? t("crons:jobs.promptPlaceholder") : t("crons:jobs.messagePlaceholder")
					}
					value={messageText.value}
					onInput={(e) => {
						messageText.value = (e.target as HTMLTextAreaElement).value;
					}}
				/>
				<label className="text-xs text-[var(--muted)]">{t("crons:jobs.modelAgentTurn")}</label>
				<ModelAccountSelect
					models={modelsSig.value}
					model={jobModel.value}
					account={jobAccount.value}
					deletedAccount={job?.accountRemovedLabel}
					onChange={(model, account) => {
						jobModel.value = model;
						jobAccount.value = account;
					}}
					placeholder={defaultModelPlaceholder()}
					accountFieldId="cronAccount"
				/>
				<p className="text-xs text-[var(--muted)] mt-1">{t("crons:jobs.modelAgentTurnHint")}</p>

				{payloadKind.value === "agentTurn" && (
					<div style={{ marginTop: "12px", borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
						<label className="text-xs text-[var(--muted)] flex items-center gap-2">
							<input
								type="checkbox"
								checked={deliverToChannel.value}
								onChange={(e) => {
									deliverToChannel.value = (e.target as HTMLInputElement).checked;
								}}
							/>{" "}
							{t("crons:jobs.deliverOutput")}
						</label>
						{deliverToChannel.value && (
							<>
								<div className="mt-3">
									<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:jobs.channelAccount")}</label>
									<ComboSelect
										options={channelAccounts.value.map((c) => ({ value: c.account_id, label: c.name || c.account_id }))}
										value={deliverChannel.value}
										onChange={(v: string) => {
											deliverChannel.value = v;
										}}
										placeholder={t("crons:jobs.selectAccount")}
										searchPlaceholder={t("crons:search.channels")}
									/>
								</div>
								<div className="mt-3">
									<label className="block text-xs text-[var(--muted)] mb-1">{t("crons:jobs.chatIdRecipient")}</label>
									<input
										className="provider-key-input"
										placeholder="Telegram chat_id"
										value={deliverTo.value}
										onInput={(e) => {
											deliverTo.value = (e.target as HTMLInputElement).value;
										}}
									/>
								</div>
							</>
						)}
					</div>
				)}

				<label className="text-xs text-[var(--muted)]">{t("crons:modal.sessionTargetLabel")}</label>
				<select
					data-field="target"
					className="provider-key-input"
					value={sessionTarget.value}
					onChange={(e) => {
						sessionTarget.value = (e.target as HTMLSelectElement).value;
						payloadKind.value = (e.target as HTMLSelectElement).value === "main" ? "systemEvent" : "agentTurn";
					}}
				>
					<option value="isolated">{t("crons:modal.targetIsolated")}</option>
					<option value="main">{t("crons:modal.targetMain")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("crons:jobs.executionTarget")}</label>
				<select
					data-field="executionTarget"
					className="provider-key-input"
					value={executionTarget.value}
					onChange={(e) => {
						executionTarget.value = (e.target as HTMLSelectElement).value;
					}}
				>
					<option value="sandbox">{t("crons:heartbeat.sandboxTitle")}</option>
					<option value="host">{t("crons:jobs.host")}</option>
				</select>
				<div>
					<label className="text-xs text-[var(--muted)]">{t("crons:heartbeat.sandboxImageLabel")}</label>
					<ComboSelect
						options={sandboxImages.value.map((img) => ({ value: img.tag, label: img.tag }))}
						value={jobSandboxImage.value}
						onChange={(v: string) => {
							jobSandboxImage.value = v;
						}}
						placeholder={t("crons:heartbeat.sandboxImagePlaceholder")}
						searchPlaceholder={t("crons:heartbeat.sandboxSearchPlaceholder")}
					/>
					<p className="text-xs text-[var(--muted)] mt-1">{t("crons:jobs.sandboxOnly")}</p>
				</div>
				<label className="text-xs text-[var(--muted)] flex items-center gap-2">
					<input
						data-field="deleteAfter"
						type="checkbox"
						checked={deleteAfterRun.value}
						onChange={(e) => {
							deleteAfterRun.value = (e.target as HTMLInputElement).checked;
						}}
					/>{" "}
					{t("crons:modal.deleteAfterRun")}
				</label>
				<label className="text-xs text-[var(--muted)] flex items-center gap-2">
					<input
						data-field="enabled"
						type="checkbox"
						checked={jobEnabled.value}
						onChange={(e) => {
							jobEnabled.value = (e.target as HTMLInputElement).checked;
						}}
					/>{" "}
					{t("crons:jobs.headerEnabled")}
				</label>
				<div className="btn-row-mt">
					<button
						className="provider-btn provider-btn-secondary"
						onClick={() => {
							showModal.value = false;
							editingJob.value = null;
						}}
					>
						{t("common:actions.cancel")}
					</button>
					<button className="provider-btn" onClick={onSave} disabled={saving.value}>
						{saving.value ? t("common:actions.saving") : isEdit ? t("common:actions.update") : t("crons:modal.create")}
					</button>
				</div>
			</div>
		</Modal>
	);
}

// ── Section panels ───────────────────────────────────────────

/** Deleting an account anywhere changes what the jobs say. */
function useFreshJobs(): void {
	useEffect(() => {
		if (connected.value) loadJobs();
		return onEvent("providers.accounts.changed", loadJobs);
	}, [connected.value]);
}

function HeartbeatPanel(): VNode {
	useEffect(() => {
		loadHeartbeatStatus();
		loadSandboxImages();
		loadHeartbeatRuns();
	}, []);
	useFreshJobs();
	return (
		<div className="p-6">
			<HeartbeatSection />
		</div>
	);
}

function CronJobsPanel(): VNode {
	useFreshJobs();
	useEffect(() => {
		loadStatus();
		loadSandboxImages();
		loadChannelAccounts();
	}, []);
	return (
		<div className="p-4 flex flex-col gap-4">
			<div className="flex items-center gap-3">
				<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("crons:jobs.title")}</h2>
				<button
					className="provider-btn"
					onClick={() => {
						editingJob.value = null;
						showModal.value = true;
					}}
				>
					{t("crons:jobs.addJob")}
				</button>
			</div>
			<StatusBar />
			<CronJobTable />
			<RunHistoryPanel />
		</div>
	);
}

// ── Main page ───────────────────────────────────────────────

function CronsPage(): VNode {
	return (
		<div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
			{activeSection.value === "jobs" && <CronJobsPanel />}
			{activeSection.value === "heartbeat" && <HeartbeatPanel />}
			<CronModal />
			<ConfirmDialog />
		</div>
	);
}

export function initCrons(container: HTMLElement, param?: string | null): void {
	_cronsContainer = container;
	container.style.cssText = "padding:0;overflow:hidden;";
	cronJobs.value = (gon.get("crons") as CronJob[] | null) || [];
	cronStatus.value = gon.get("cron_status") as CronStatusInfo | null;
	heartbeatConfig.value = (gon.get("heartbeat_config") as HeartbeatConfig | null) || {};
	runsHistory.value = null;
	showModal.value = false;
	editingJob.value = null;
	heartbeatStatus.value = null;
	heartbeatRuns.value = (gon.get("heartbeat_runs") as CronRun[] | null) || [];
	sandboxImages.value = [];
	channelAccounts.value = [];
	heartbeatModel.value = (gon.get("heartbeat_config") as HeartbeatConfig | null)?.model || "";
	heartbeatAccount.value = (gon.get("heartbeat_config") as HeartbeatConfig | null)?.account || "";
	heartbeatSandboxImage.value = (gon.get("heartbeat_config") as HeartbeatConfig | null)?.sandbox_image || "";
	activeSection.value = param === "heartbeat" ? "heartbeat" : "jobs";
	loadHeartbeatRuns();
	loadHeartbeatStatus();
	render(<CronsPage />, container);
}

export function teardownCrons(): void {
	if (_cronsContainer) render(null, _cronsContainer);
	_cronsContainer = null;
}
