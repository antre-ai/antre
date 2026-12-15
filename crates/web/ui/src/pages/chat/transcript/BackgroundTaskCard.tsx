// ── Background command cards ────────────────────────────────
//
// The server tells the agent a background command ended with a user-role
// message carrying a `background_task` origin. The agent reads the text; the
// transcript shows this card instead. The exec call that started a command
// shows the live part (status, stop) through `BackgroundTaskLive`.

import { useState } from "preact/hooks";
import { useTranslation } from "../../../i18n";
import { showToast } from "../../../ui";
import { statusLabel } from "../ShellTaskTray";
import {
	type BackgroundTaskNotice,
	type ShellTask,
	sendToBackground,
	shellStatusTone,
	shellTasks,
	showShellTask,
	stopShellTask,
} from "../shell-tasks";
import { formatElapsed } from "./tools/ToolCallCard";

interface TaskActionsProps {
	taskId: string;
	live: ShellTask | undefined;
}

function TaskActions({ taskId, live }: TaskActionsProps) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	if (!live) return null;
	const stop = async () => {
		setBusy(true);
		const ok = await stopShellTask(taskId);
		setBusy(false);
		if (!ok) showToast(t("shellTasks.stopFailed"), "error");
	};
	return (
		<span className="bg-task-actions">
			<button type="button" className="queued-action" onClick={() => showShellTask(taskId)}>
				{t("shellTasks.card.openPanel")}
			</button>
			{live.status === "running" ? (
				<button type="button" className="queued-action" disabled={busy} onClick={() => void stop()}>
					{t("shellTasks.stop")}
				</button>
			) : null}
		</span>
	);
}

interface BackgroundTaskCardProps {
	notice: BackgroundTaskNotice;
	itemId: string;
	historyIndex?: number;
}

/** The end of a background command, in place of the message the agent got. */
export function BackgroundTaskCard({ notice, itemId, historyIndex }: BackgroundTaskCardProps) {
	const { t } = useTranslation("chat");
	const live = shellTasks.value.find((task) => task.id === notice.taskId);
	const tone = shellStatusTone(notice.status, notice.exitCode);
	const tail = notice.tail.trim();
	return (
		<div
			className={`msg bg-task-card bg-task-${tone}`}
			data-item-id={itemId}
			data-history-index={historyIndex}
			data-task-id={notice.taskId}
			data-testid="bg-task-card"
		>
			<div className="bg-task-head">
				<span className="icon icon-sm icon-terminal" aria-hidden="true" />
				<span className="bg-task-label">{t("shellTasks.card.ended")}</span>
				<code className="bg-task-command" title={notice.command}>
					{notice.command}
				</code>
				<span className={`delegation-status delegation-status-${tone}`}>{statusLabel(notice, t)}</span>
				<span className="bg-task-duration">{formatElapsed(notice.durationMs)}</span>
			</div>
			{notice.error ? <div className="delegation-error">{notice.error}</div> : null}
			{tail ? (
				<details className="bg-task-output">
					<summary>{t("shellTasks.card.lastOutput")}</summary>
					<pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs font-mono">{tail}</pre>
				</details>
			) : (
				<div className="bg-task-empty">{t("shellTasks.card.noOutput")}</div>
			)}
			<TaskActions taskId={notice.taskId} live={live} />
		</div>
	);
}

/** Lets the user stop waiting on a running exec call: the command goes on in the background. */
export function SendToBackgroundButton({ toolCallId }: { toolCallId: string }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const send = async () => {
		setBusy(true);
		const ok = await sendToBackground(toolCallId);
		setBusy(false);
		if (!ok) showToast(t("shellTasks.sendToBackgroundFailed"), "error");
	};
	return (
		<div className="bg-task-live">
			<span className="bg-task-actions">
				<button type="button" className="queued-action" disabled={busy} onClick={() => void send()}>
					{t("shellTasks.sendToBackground")}
				</button>
			</span>
		</div>
	);
}

/** Live state of a command an exec call started in the background. */
export function BackgroundTaskLive({ taskId }: { taskId: string }) {
	const { t } = useTranslation("chat");
	const live = shellTasks.value.find((task) => task.id === taskId);
	if (!live) return null;
	const tone = shellStatusTone(live.status, live.exitCode);
	return (
		<div className="bg-task-live" data-testid="bg-task-live" data-task-id={taskId} data-status={live.status}>
			<span className="bg-task-label">{t("shellTasks.card.background")}</span>
			<span className={`delegation-status delegation-status-${tone}`}>{statusLabel(live, t)}</span>
			<TaskActions taskId={taskId} live={live} />
		</div>
	);
}
