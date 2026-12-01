// ── Background commands ─────────────────────────────────────
//
// Commands the agent started with `exec` and `background: true`. The server
// keeps them in memory (`shell_tasks.*`); this module mirrors the active
// session's for the tray.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";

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

/** Background commands of the session on screen, newest first. */
export const shellTasks = signal<ShellTask[]>([]);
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

export async function fetchShellOutput(id: string, since: number): Promise<ShellOutput | null> {
	const res = await sendRpc<ShellOutput>("shell_tasks.output", { id, since });
	return res.ok && res.payload ? res.payload : null;
}

export async function stopShellTask(id: string): Promise<boolean> {
	const res = await sendRpc("shell_tasks.stop", { id });
	return res.ok;
}
