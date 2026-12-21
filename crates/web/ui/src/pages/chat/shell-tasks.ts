// ── Background commands ─────────────────────────────────────
//
// Commands the agent started with `exec` and `background: true`. The server
// keeps them in memory (`shell_tasks.*`); this module mirrors the active
// session's for the tray.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { callRpc, sendRpc } from "../../helpers";
import type { SubAgentNotice } from "./delegation";
import type { GoalTurnNotice } from "./goal";
import type { HookNotice } from "./transcript/HookOutput";
import type { SessionSender } from "./transcript/SessionMessageRow";

export type ShellTaskStatus = "running" | "exited" | "failed" | "stopped";

export interface ShellTask {
	id: string;
	sessionKey: string;
	command: string;
	status: ShellTaskStatus;
	exitCode: number | null;
	error: string | null;
	startedAt: number;
	finishedAt: number | null;
	outputBytes: number;
}

export interface ShellOutput {
	task: ShellTask;
	output: string;
	next: number;
	skipped: number;
}

/** A background command as it stood when its ending was announced. */
export interface BackgroundTaskNotice {
	kind: "background_task";
	taskId: string;
	command: string;
	status: ShellTaskStatus;
	exitCode?: number;
	error?: string;
	durationMs: number;
	tail: string;
}

/** Why a user-role message was sent by the server; mirrors `MessageOrigin`. */
export type MessageOrigin = BackgroundTaskNotice | GoalTurnNotice | SubAgentNotice | HookNotice | SessionSender;

export function isMessageOrigin(value: unknown): value is MessageOrigin {
	if (!value || typeof value !== "object") return false;
	const origin = value as {
		kind?: unknown;
		taskId?: unknown;
		objective?: unknown;
		turn?: unknown;
		event?: unknown;
		output?: unknown;
	};
	if (origin.kind === "background_task" || origin.kind === "sub_agent") return typeof origin.taskId === "string";
	if (origin.kind === "hook") return typeof origin.event === "string" && typeof origin.output === "string";
	if (origin.kind === "session") return typeof (value as { sessionKey?: unknown }).sessionKey === "string";
	return origin.kind === "goal" && typeof origin.objective === "string" && typeof origin.turn === "number";
}

/** How a command went, in the words of a task given to another agent. */
export function shellStatusTone(
	status: ShellTaskStatus,
	exitCode?: number | null,
): "running" | "completed" | "failed" | "cancelled" {
	if (status === "running") return "running";
	if (status === "stopped") return "cancelled";
	return status === "failed" || exitCode !== 0 ? "failed" : "completed";
}

/** Background commands of the session on screen, newest first. */
export const shellTasks = signal<ShellTask[]>([]);

/** A request to show one task in the tray; `seq` repeats a request for the same task. */
export const shellTrayRequest = signal<{ taskId: string; seq: number } | null>(null);

/** Open the tasks tray on a task's output. */
export function showShellTask(taskId: string): void {
	shellTrayRequest.value = { taskId, seq: (shellTrayRequest.value?.seq ?? 0) + 1 };
}
let trackedSession = "";

function withTask(tasks: ShellTask[], task: ShellTask): ShellTask[] {
	const others = tasks.filter((entry) => entry.id !== task.id);
	return [task, ...others].sort((a, b) => b.startedAt - a.startedAt);
}

export async function refreshShellTasks(sessionKey: string): Promise<void> {
	trackedSession = sessionKey;
	if (!sessionKey) {
		shellTasks.value = [];
		return;
	}
	const res = await sendRpc<{ tasks: ShellTask[] }>("shell_tasks.list", { sessionKey });
	if (trackedSession !== sessionKey) return;
	const listed = res.ok && res.payload ? res.payload.tasks : [];
	// Keep updates that arrived while the list was loading: they are newer.
	shellTasks.value = shellTasks.value.filter((task) => task.sessionKey === sessionKey).reduce(withTask, listed);
}

/** Keep the tray in sync with server-side changes. Returns the unsubscribe. */
export function watchShellTasks(): () => void {
	return onEvent("shell_tasks.updated", (payload) => {
		const task = (payload as { task?: ShellTask }).task;
		if (!task || task.sessionKey !== trackedSession) return;
		shellTasks.value = withTask(shellTasks.value, task);
	});
}

// These throw why the server refuses.

export function fetchShellOutput(id: string, since: number): Promise<ShellOutput> {
	return callRpc<ShellOutput>("shell_tasks.output", { id, since });
}

/** Let a command the agent is waiting for run on in the background. */
export async function sendToBackground(toolCallId: string): Promise<void> {
	await callRpc("shell_tasks.background", { sessionKey: trackedSession, toolCallId });
}

export async function stopShellTask(id: string): Promise<void> {
	await callRpc("shell_tasks.stop", { id });
}
