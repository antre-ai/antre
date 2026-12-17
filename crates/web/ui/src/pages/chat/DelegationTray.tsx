// ── Background tasks: a chip beside the run status ──────────

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import {
	cancelTask,
	type DelegatedTask,
	type DelegatedTaskDetail,
	delegatedTasks,
	fetchTaskDetail,
	refreshDelegatedTasks,
	rerunTask,
	type TranscriptEvent,
	watchDelegatedTasks,
} from "./delegation";
import { FinishedFold } from "./FinishedFold";

const TRANSCRIPT_REFRESH_MS = 3000;

function StepLine({ step }: { step: TranscriptEvent }) {
	const { t } = useTranslation("chat");
	switch (step.kind) {
		case "tool_call":
			return (
				<div className="delegation-step">
					<span className="delegation-step-kind">{t("delegation.stepCall", { name: step.name })}</span>
					<code className="delegation-step-body">{step.arguments}</code>
				</div>
			);
		case "tool_result":
			return (
				<div className={`delegation-step${step.success ? "" : " failed"}`}>
					<span className="delegation-step-kind">
						{step.success
							? t("delegation.stepOk", { name: step.name })
							: t("delegation.stepFailed", { name: step.name })}
					</span>
					<code className="delegation-step-body">{step.summary}</code>
				</div>
			);
		case "text":
			return <div className="delegation-step delegation-step-text">{step.text}</div>;
		default:
			return <div className="delegation-step delegation-step-note">{step.text}</div>;
	}
}

interface TranscriptDialogProps {
	taskId: string;
	onClose: () => void;
}

function TranscriptDialog({ taskId, onClose }: TranscriptDialogProps) {
	const { t } = useTranslation("chat");
	const [detail, setDetail] = useState<DelegatedTaskDetail | null>(null);
	const running = detail?.task.status === "running";
	useEffect(() => {
		let alive = true;
		const load = () => {
			void fetchTaskDetail(taskId).then((next) => {
				if (alive) setDetail(next);
			});
		};
		load();
		const timer = running ? window.setInterval(load, TRANSCRIPT_REFRESH_MS) : 0;
		return () => {
			alive = false;
			if (timer) window.clearInterval(timer);
		};
	}, [taskId, running]);
	return (
		<div className="provider-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("delegation.transcript")}>
			<div className="provider-modal delegation-dialog">
				<div className="provider-modal-header">
					<div className="provider-item-name truncate">{detail?.task.task ?? t("delegation.transcript")}</div>
					<button type="button" className="provider-btn provider-btn-secondary provider-btn-sm" onClick={onClose}>
						{t("delegation.close")}
					</button>
				</div>
				<div className="provider-modal-body delegation-dialog-body">
					{detail === null ? (
						<div className="text-xs text-[var(--muted)]">{t("delegation.loading")}</div>
					) : (
						<>
							{detail.transcript.length === 0 ? (
								<div className="text-xs text-[var(--muted)]">{t("delegation.noSteps")}</div>
							) : (
								detail.transcript.map((step) => <StepLine key={step.seq} step={step} />)
							)}
							{detail.task.error ? <div className="delegation-error">{detail.task.error}</div> : null}
						</>
					)}
				</div>
			</div>
		</div>
	);
}

function TaskRow({ task, onOpen }: { task: DelegatedTask; onOpen: (id: string) => void }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const act = async (action: () => Promise<boolean>, failure: string) => {
		setBusy(true);
		const ok = await action();
		setBusy(false);
		if (!ok) showToast(failure, "error");
	};
	const canRerun = task.resumable && (task.status === "failed" || task.status === "cancelled");
	return (
		<div className="delegation-row" data-task-id={task.task_id} data-status={task.status}>
			<span className={`delegation-status delegation-status-${task.status}`}>
				{t(`delegation.status.${task.status}`)}
			</span>
			<span className="delegation-task" title={task.task}>
				{task.task}
			</span>
			{task.attempts > 1 ? (
				<span className="delegation-meta">{t("delegation.attempt", { count: task.attempts })}</span>
			) : null}
			<span className="delegation-meta">{task.model}</span>
			<button type="button" className="queued-action" onClick={() => onOpen(task.task_id)}>
				{t("delegation.transcript")}
			</button>
			{task.status === "running" ? (
				<button
					type="button"
					className="queued-action"
					disabled={busy}
					onClick={() => void act(() => cancelTask(task.task_id), t("delegation.cancelFailed"))}
				>
					{t("delegation.cancel")}
				</button>
			) : null}
			{canRerun ? (
				<button
					type="button"
					className="queued-action"
					disabled={busy}
					onClick={() => void act(() => rerunTask(task.task_id), t("delegation.rerunFailed"))}
				>
					{t("delegation.rerun")}
				</button>
			) : null}
		</div>
	);
}

export function DelegationTray() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const tasks = delegatedTasks.value;
	const [expanded, setExpanded] = useState(false);
	const [openTask, setOpenTask] = useState<string | null>(null);
	useEffect(() => watchDelegatedTasks(), []);
	const isConnected = connected.value;
	// A direct page load mounts this before the socket is up; refetch on (re)connect.
	useEffect(() => {
		if (isConnected) void refreshDelegatedTasks(sessionKey);
	}, [sessionKey, isConnected]);
	if (tasks.length === 0) return null;
	const active = tasks.filter((task) => task.status === "running");
	const finished = tasks.filter((task) => task.status !== "running");
	const running = active.length;
	const row = (task: (typeof tasks)[number]) => <TaskRow key={task.task_id} task={task} onOpen={setOpenTask} />;
	return (
		<div className="shell-task-chip" data-testid="delegation-tray" data-running={running > 0}>
			<button
				type="button"
				className="shell-task-chip-btn"
				aria-expanded={expanded}
				onClick={() => setExpanded(!expanded)}
			>
				<span className="an-i an-i--sm an-i-agent" aria-hidden="true" />
				<span>
					{running > 0
						? t("delegation.summaryRunning", { count: running })
						: t("delegation.summary", { count: tasks.length })}
				</span>
				<span className={`an-i an-i--sm ${expanded ? "an-i-chevron-down" : "an-i-chevron-right"}`} aria-hidden="true" />
			</button>
			{expanded ? (
				<div className="shell-task-list delegation-list">
					{(running > 0 ? active : tasks).map(row)}
					{running > 0 ? (
						<FinishedFold count={finished.length} label={t("delegation.finished", { count: finished.length })}>
							{finished.map(row)}
						</FinishedFold>
					) : null}
				</div>
			) : null}
			{openTask ? <TranscriptDialog taskId={openTask} onClose={() => setOpenTask(null)} /> : null}
		</div>
	);
}
