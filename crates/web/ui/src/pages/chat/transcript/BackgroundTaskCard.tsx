// ── Background command cards ────────────────────────────────
//
// The server tells the agent a background command ended with a user-role
// message carrying a `background_task` origin. The agent reads the text; the
// transcript shows this card instead. The exec call that started a command
// shows the live part (status, stop) through `BackgroundTaskLive`.

import { useState } from "preact/hooks";
import { Badge, type Tone } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions, Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Notice } from "../../../components/ui/Notice";
import { cutTipAttributes } from "../../../components/ui/Tooltip";
import { formatDuration } from "../../../format";
import { useTranslation } from "../../../i18n";
import { withReason } from "../../../refusal";
import { showToast } from "../../../ui";
import { keepFocusAfter } from "../keep-focus-after";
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

export const OUTCOME_TONES: Record<ReturnType<typeof shellStatusTone>, Tone> = {
	running: "accent",
	completed: "ok",
	failed: "error",
	cancelled: "neutral",
};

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
		try {
			await keepFocusAfter(() => stopShellTask(taskId).finally(() => setBusy(false)));
		} catch (cause) {
			showToast(withReason(t("shellTasks.stopFailed"), cause), "error");
		}
	};
	return (
		<Actions>
			<Button size="sm" onClick={() => showShellTask(taskId)}>
				{t("shellTasks.card.openPanel")}
			</Button>
			{live.status === "running" ? (
				<Button size="sm" variant="danger" busy={busy} onClick={() => void stop()}>
					{t("shellTasks.stop")}
				</Button>
			) : null}
		</Actions>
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
	const outcome = shellStatusTone(notice.status, notice.exitCode);
	const tail = notice.tail.trim();
	return (
		<Card
			icon="terminal"
			title={t("shellTasks.card.title")}
			actions={
				<>
					<Badge tone={OUTCOME_TONES[outcome]}>{statusLabel(notice, t)}</Badge>
					<span className="an-type-small text-ink-muted">{formatDuration(notice.durationMs)}</span>
				</>
			}
			data-item-id={itemId}
			data-history-index={historyIndex}
			data-task-id={notice.taskId}
			data-outcome={outcome}
			data-testid="bg-task-card"
		>
			<code className="task-command" {...cutTipAttributes(notice.command)}>
				{notice.command}
			</code>
			{notice.error ? (
				<Notice compact tone="error" live="off">
					{notice.error}
				</Notice>
			) : null}
			{tail ? (
				<Disclosure label={t("shellTasks.card.lastOutput")}>
					<CodeBlock label={t("shellTasks.card.lastOutput")} text={tail} wrap className="max-h-64" />
				</Disclosure>
			) : (
				<div className="an-type-small text-ink-muted">{t("shellTasks.card.noOutput")}</div>
			)}
			<TaskActions taskId={notice.taskId} live={live} />
		</Card>
	);
}

/** Lets the user stop waiting on a running exec call: the command goes on in the background. */
export function SendToBackgroundButton({ toolCallId }: { toolCallId: string }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const send = async () => {
		setBusy(true);
		try {
			await keepFocusAfter(() => sendToBackground(toolCallId).finally(() => setBusy(false)));
		} catch (cause) {
			showToast(withReason(t("shellTasks.sendToBackgroundFailed"), cause), "error");
		}
	};
	return (
		<Actions>
			<Button size="sm" busy={busy} onClick={() => void send()}>
				{t("shellTasks.sendToBackground")}
			</Button>
		</Actions>
	);
}

/** Live state of a command an exec call started in the background. */
export function BackgroundTaskLive({ taskId }: { taskId: string }) {
	const { t } = useTranslation("chat");
	const live = shellTasks.value.find((task) => task.id === taskId);
	if (!live) return <div className="text-ink-muted">{t("shellTasks.card.background")}</div>;
	const outcome = shellStatusTone(live.status, live.exitCode);
	return (
		<div className="bg-task-live" data-testid="bg-task-live" data-task-id={taskId} data-status={live.status}>
			<span className="text-ink-muted">{t("shellTasks.card.background")}</span>
			<Badge tone={OUTCOME_TONES[outcome]}>{statusLabel(live, t)}</Badge>
			<TaskActions taskId={taskId} live={live} />
		</div>
	);
}
