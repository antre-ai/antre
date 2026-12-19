// Scheduled jobs and the heartbeat: what the server says, shared by the two pages.

import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { fetchChannelStatus } from "../../channel-utils";
import { onEvent } from "../../events";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import { connected } from "../../signals";
import type { RpcResponse } from "../../types";
import { showToast } from "../../ui";

// ── Types ────────────────────────────────────────────────────

export interface CronSchedule {
	kind: string;
	expr?: string;
	tz?: string;
	at_ms?: number;
	every_ms?: number;
}

export interface CronPayload {
	kind: string;
	text?: string;
	message?: string;
	model?: string;
	accountId?: string | null;
	deliver?: boolean;
	channel?: string;
	to?: string;
}

export interface CronJob {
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
	state?: { lastStatus?: string; nextRunAtMs?: number; runningAtMs?: number };
	sandbox?: { enabled?: boolean; image?: string };
}

export interface CronStatusInfo {
	running: boolean;
	jobCount: number;
	enabledCount: number;
	nextRunAtMs?: number;
}

export interface HeartbeatConfig {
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

export interface HeartbeatStatusInfo {
	promptSource?: string;
	job?: CronJob;
}

export interface CronRun {
	startedAtMs: number;
	status: string;
	durationMs: number;
	error?: string;
	inputTokens?: number;
	outputTokens?: number;
}

/** The runs of a job, or why they are not there. */
export interface LoadedRuns {
	/** Null while they load, and after a failure. */
	runs: CronRun[] | null;
	error: string | null;
}

export interface RunsHistory extends LoadedRuns {
	jobId: string;
	jobName: string;
}

interface SandboxImage {
	tag: string;
}

interface ChannelAccount {
	account_id: string;
	name?: string;
	status: string;
}

// ── State ────────────────────────────────────────────────────

export const cronJobs = signal<CronJob[]>([]);
/** Why the last `cron.list` failed: the jobs shown are then older. */
export const jobsError = signal<string | null>(null);
/** Jobs started from this page whose run is not over. */
export const startedJobs = signal<ReadonlySet<string>>(new Set());
export const cronStatus = signal<CronStatusInfo | null>(null);
export const runsHistory = signal<RunsHistory | null>(null);
/** The job in the dialog; null when it is closed. */
export const editedJob = signal<CronJob | "new" | null>(null);

export const heartbeatConfig = signal<HeartbeatConfig>({});
export const heartbeatStatus = signal<HeartbeatStatusInfo | null>(null);
export const heartbeatRuns = signal<LoadedRuns>({ runs: [], error: null });

export const sandboxImages = signal<SandboxImage[]>([]);
export const channelAccounts = signal<ChannelAccount[]>([]);

/** Starts again from what came with the page. */
export function resetCrons(): void {
	cronJobs.value = (gon.get("crons") as CronJob[] | null) || [];
	jobsError.value = null;
	cronStatus.value = gon.get("cron_status") as CronStatusInfo | null;
	runsHistory.value = null;
	editedJob.value = null;
	heartbeatConfig.value = (gon.get("heartbeat_config") as HeartbeatConfig | null) || {};
	heartbeatStatus.value = null;
	heartbeatRuns.value = { runs: (gon.get("heartbeat_runs") as CronRun[] | null) || [], error: null };
	sandboxImages.value = [];
	channelAccounts.value = [];
}

// ── Calls ────────────────────────────────────────────────────

export function loadSandboxImages(): void {
	fetch("/api/images/cached")
		.then((response) => response.json())
		.then((data) => {
			sandboxImages.value = data?.images || [];
		})
		.catch(() => {
			/* optional */
		});
}

export function loadChannelAccounts(): void {
	fetchChannelStatus().then((answer: unknown) => {
		const res = answer as { ok?: boolean; payload?: { channels?: ChannelAccount[] } } | null;
		if (!res?.ok) return;
		channelAccounts.value = (res.payload?.channels || []).filter((channel) => channel.status === "connected");
	});
}

export function loadHeartbeatStatus(): void {
	sendRpc("heartbeat.status", {}).then((res) => {
		if (res?.ok) heartbeatStatus.value = res.payload as HeartbeatStatusInfo;
	});
}

export function findHeartbeatJob(): CronJob | null {
	return cronJobs.value.find((job) => job.name === "__heartbeat__") || heartbeatStatus.value?.job || null;
}

function runsOf(res: RpcResponse): LoadedRuns {
	if (res?.ok) return { runs: (res.payload as CronRun[]) || [], error: null };
	return { runs: null, error: t("crons:runs.loadFailed", { error: refusalReason(res?.error) }) };
}

export function loadHeartbeatRuns(): void {
	if (!findHeartbeatJob()) {
		heartbeatRuns.value = { runs: heartbeatRuns.value.runs || [], error: null };
		return;
	}
	heartbeatRuns.value = { runs: null, error: null };
	sendRpc("heartbeat.runs", { limit: 10 }).then((res) => {
		heartbeatRuns.value = runsOf(res);
	});
}

export function loadHistory(job: Pick<CronJob, "id" | "name">): void {
	const history = { jobId: job.id, jobName: job.name };
	runsHistory.value = { ...history, runs: null, error: null };
	sendRpc("cron.runs", { id: job.id }).then((res) => {
		// The user may have closed it, or opened the one of another job.
		if (runsHistory.value?.jobId === job.id) runsHistory.value = { ...history, ...runsOf(res) };
	});
}

export function loadStatus(): void {
	sendRpc("cron.status", {}).then((res) => {
		if (res?.ok) cronStatus.value = res.payload as CronStatusInfo;
	});
}

export function loadJobs(): void {
	sendRpc("cron.list", {}).then((res) => {
		if (res?.ok) cronJobs.value = (res.payload as CronJob[]) || [];
		jobsError.value = res?.ok ? null : t("crons:jobs.loadFailed", { error: refusalReason(res?.error) });
	});
}

export function refreshJobs(): void {
	loadJobs();
	loadStatus();
}

/** Both `run` methods answer when the run is over, and an agent may take minutes. */
export const RUN_TIMEOUT_MS = 600_000;

export async function runJob(job: CronJob): Promise<void> {
	startedJobs.value = new Set([...startedJobs.value, job.id]);
	const res = await sendRpc("cron.run", { id: job.id, force: true }, RUN_TIMEOUT_MS);
	startedJobs.value = new Set([...startedJobs.value].filter((id) => id !== job.id));
	if (!res?.ok) {
		showToast(t("crons:jobs.runFailed", { name: job.name, error: refusalReason(res?.error) }), "error");
	}
	refreshJobs();
	if (runsHistory.value?.jobId === job.id) loadHistory(job);
}

/** Deleting an account anywhere changes what the jobs say. */
export function useFreshJobs(): void {
	useEffect(() => {
		if (connected.value) loadJobs();
		return onEvent("providers.accounts.changed", loadJobs);
	}, [connected.value]);
}
