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
	/** Where the intervals are counted from. */
	anchor_ms?: number;
}

/** The fields of the forms; an agent or the CLI may have set others. */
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

/** The same session at each run, instead of a new one. */
export interface NamedSession {
	named: string;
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
	sessionTarget?: "main" | "isolated" | NamedSession;
	deleteAfterRun?: boolean;
	state?: { lastStatus?: string; nextRunAtMs?: number; runningAtMs?: number };
	sandbox?: { enabled?: boolean; image?: string | null };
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

/** Id and name of the job of the heartbeat. */
const HEARTBEAT = "__heartbeat__";

// ── State ────────────────────────────────────────────────────

export const cronJobs = signal<CronJob[]>([]);
/** Why the last `cron.list` failed: the jobs shown are then older. */
export const jobsError = signal<string | null>(null);
/** Jobs started by the user whose run is not over; a change of page does not end it. */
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
	return cronJobs.value.find((job) => job.name === HEARTBEAT) || heartbeatStatus.value?.job || null;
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
	// The runs on screen stay until the new ones are here; an empty list may only be older.
	const { runs } = heartbeatRuns.value;
	heartbeatRuns.value = { runs: runs?.length ? runs : null, error: null };
	sendRpc("heartbeat.runs", { limit: 10 }).then((res) => {
		heartbeatRuns.value = runsOf(res);
	});
}

export function loadHistory(job: Pick<CronJob, "id" | "name">): void {
	const history = { jobId: job.id, jobName: job.name };
	const shown = runsHistory.value?.jobId === job.id ? runsHistory.value.runs : null;
	runsHistory.value = { ...history, runs: shown, error: null };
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
const RUN_TIMEOUT_MS = 600_000;
const RUNNING_REFRESH_MS = 5000;

async function run(id: string, method: string, params: unknown): Promise<RpcResponse> {
	startedJobs.value = new Set([...startedJobs.value, id]);
	const res = await sendRpc(method, params, RUN_TIMEOUT_MS);
	startedJobs.value = new Set([...startedJobs.value].filter((other) => other !== id));
	return res;
}

export async function runJob(job: CronJob): Promise<void> {
	const res = await run(job.id, "cron.run", { id: job.id, force: true });
	if (!res?.ok) {
		showToast(t("crons:jobs.runFailed", { name: job.name, error: refusalReason(res?.error) }), "error");
	}
	refreshJobs();
	if (runsHistory.value?.jobId === job.id) loadHistory(job);
}

export async function runHeartbeat(): Promise<void> {
	const res = await run(HEARTBEAT, "heartbeat.run", {});
	if (!res?.ok) showToast(t("crons:heartbeat.runFailed", { error: refusalReason(res?.error) }), "error");
	refreshJobs();
	loadHeartbeatStatus();
}

/** Started from this page, also before the user went to another one, or by the clock. */
export function isJobRunning(job: CronJob | null): boolean {
	return !!job && (startedJobs.value.has(job.id) || !!job.state?.runningAtMs);
}

/** Nothing tells the page that a run it did not start is over: asks until then. */
export function useRunWatch(jobs: CronJob[]): void {
	const watched = jobs.some((job) => job.state?.runningAtMs && !startedJobs.value.has(job.id));
	useEffect(() => {
		if (!watched) return;
		const timer = setInterval(refreshJobs, RUNNING_REFRESH_MS);
		return () => clearInterval(timer);
	}, [watched]);
}

/** Deleting an account anywhere changes what the jobs say. */
export function useFreshJobs(): void {
	useEffect(() => {
		if (connected.value) loadJobs();
		return onEvent("providers.accounts.changed", loadJobs);
	}, [connected.value]);
}
