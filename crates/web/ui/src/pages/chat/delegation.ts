// ── Background tasks (durable delegation) ───────────────────
//
// Sub-agents started with `spawn_agent` and `nonblocking: true` run in the
// background and survive restarts. The server keeps them in its database;
// this module mirrors the active session's tasks for the tray.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";

export type DelegationStatus = "running" | "completed" | "failed" | "cancelled";

export interface DelegatedTask {
	task_id: string;
	session_key: string | null;
	status: DelegationStatus;
	task: string;
	model: string;
	preset: string | null;
	started_at: string;
	finished_at: string | null;
	elapsed_secs: number;
	iterations: number;
	tool_calls_made: number;
	error: string | null;
	attempts: number;
	resumable: boolean;
	delivered: boolean;
	text?: string | null;
}

/** A background sub-agent as it stood when it finished; mirrors `SubAgentNotice`. */
export interface SubAgentNotice {
	kind: "sub_agent";
	taskId: string;
	task: string;
	outcome: "completed" | "failed";
	model: string;
	preset?: string;
	durationMs: number;
	toolCallsMade: number;
	result: string;
	error?: string;
}

export type TranscriptStep =
	| { kind: "tool_call"; name: string; arguments: string }
	| { kind: "tool_result"; name: string; success: boolean; summary: string }
	| { kind: "text"; text: string }
	| { kind: "note"; text: string };

export type TranscriptEvent = TranscriptStep & { seq: number; atMs: number };

interface ListPayload {
	persistent: boolean;
	tasks: DelegatedTask[];
}

interface DetailPayload {
	task: DelegatedTask;
	transcript: TranscriptEvent[];
}

export interface DelegatedTaskDetail {
	task: DelegatedTask;
	transcript: TranscriptEvent[];
}

/** Tasks of the session shown in the tray, newest first. */
export const delegatedTasks = signal<DelegatedTask[]>([]);
let trackedSession = "";
/** Updates received while a list request is in flight; they are newer. */
let updatesDuringRefresh: DelegatedTask[] = [];
let refreshing = false;

function withTask(tasks: DelegatedTask[], task: DelegatedTask): DelegatedTask[] {
	const others = tasks.filter((entry) => entry.task_id !== task.task_id);
	return [task, ...others].sort((a, b) => b.started_at.localeCompare(a.started_at));
}

export async function refreshDelegatedTasks(sessionKey: string): Promise<void> {
	trackedSession = sessionKey;
	updatesDuringRefresh = [];
	if (!sessionKey) {
		delegatedTasks.value = [];
		return;
	}
	refreshing = true;
	const res = await sendRpc<ListPayload>("delegation.list", { sessionKey });
	if (trackedSession !== sessionKey) return;
	refreshing = false;
	const listed = res.ok && res.payload ? res.payload.tasks : [];
	delegatedTasks.value = updatesDuringRefresh.reduce(withTask, listed);
	updatesDuringRefresh = [];
}

/** Keep the tray in sync with server-side changes. Returns the unsubscribe. */
export function watchDelegatedTasks(): () => void {
	return onEvent("delegation.updated", (payload) => {
		const task = (payload as { task?: DelegatedTask }).task;
		if (!task || task.session_key !== trackedSession) return;
		if (refreshing) updatesDuringRefresh.push(task);
		delegatedTasks.value = withTask(delegatedTasks.value, task);
	});
}

export async function fetchTaskDetail(id: string): Promise<DelegatedTaskDetail | null> {
	const res = await sendRpc<DetailPayload>("delegation.get", { id });
	return res.ok && res.payload ? res.payload : null;
}

export async function cancelTask(id: string): Promise<boolean> {
	const res = await sendRpc("delegation.cancel", { id });
	return res.ok;
}

export async function rerunTask(id: string): Promise<boolean> {
	const res = await sendRpc("delegation.rerun", { id });
	return res.ok;
}
