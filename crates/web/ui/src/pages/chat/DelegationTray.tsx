// ── Background tasks: a chip beside the run status ──────────

import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Dialog } from "../../components/ui/Dialog";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { cutTipAttributes } from "../../components/ui/Tooltip";
import { useTranslation } from "../../i18n";
import { reasonOf, withReason } from "../../refusal";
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
import { keepFocusAfter } from "./keep-focus-after";
import { TrayButton } from "./TrayButton";
import { TASK_TONES } from "./task-tones";
import { rowName } from "./transcript/tools/shared";

const TRANSCRIPT_REFRESH_MS = 3000;

interface StepCodeProps {
	label: string;
	text: string;
	failed?: boolean;
}

function StepCode({ label, text, failed }: StepCodeProps) {
	return (
		<div className="flex flex-col gap-1">
			<div className={`text-xs ${failed ? "text-state-error" : "text-ink-muted"}`}>{label}</div>
			<CodeBlock label={label} text={text} wrap copy={false} />
		</div>
	);
}

function StepLine({ step }: { step: TranscriptEvent }) {
	const { t } = useTranslation("chat");
	switch (step.kind) {
		case "tool_call":
			return <StepCode label={t("delegation.stepCall", { name: step.name })} text={step.arguments} />;
		case "tool_result":
			return (
				<StepCode
					label={t(step.success ? "delegation.stepOk" : "delegation.stepFailed", { name: step.name })}
					text={step.summary}
					failed={!step.success}
				/>
			);
		case "text":
			return <div className="whitespace-pre-wrap">{step.text}</div>;
		default:
			return <div className="text-ink-muted">{step.text}</div>;
	}
}

interface TranscriptDialogProps {
	taskId: string;
	onClose: () => void;
}

function TranscriptDialog({ taskId, onClose }: TranscriptDialogProps) {
	const { t } = useTranslation("chat");
	const [detail, setDetail] = useState<DelegatedTaskDetail | null>(null);
	const [failure, setFailure] = useState<string | null>(null);
	const task = detail?.task ?? delegatedTasks.value.find((each) => each.task_id === taskId);
	useEffect(() => {
		let alive = true;
		let timer = 0;
		const load = async () => {
			let isRunning = true;
			try {
				const next = await fetchTaskDetail(taskId);
				if (!alive) return;
				isRunning = next.task.status === "running";
				setDetail(next);
				setFailure(null);
			} catch (cause) {
				if (!alive) return;
				setFailure(reasonOf(cause));
			}
			if (isRunning) timer = window.setTimeout(load, TRANSCRIPT_REFRESH_MS);
		};
		void load();
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [taskId]);
	return (
		<Dialog
			open
			onClose={onClose}
			title={t("delegation.transcript")}
			subtitle={task ? <StatusBadge status={task.status} /> : undefined}
			size="lg"
		>
			{task ? (
				<CodeBlock
					label={t("delegation.task")}
					text={task.task}
					showLabel
					wrap
					className="shrink-0 max-h-[106px] max-md:max-h-32"
				/>
			) : null}
			{failure ? (
				<Notice compact tone="error" title={t("delegation.loadFailed")}>
					{failure}
				</Notice>
			) : null}
			{detail ? (
				<>
					{detail.transcript.length === 0 ? (
						<div className="text-ink-muted">{t("delegation.noSteps")}</div>
					) : (
						detail.transcript.map((step) => <StepLine key={step.seq} step={step} />)
					)}
					{detail.task.error ? <Notice tone="error">{detail.task.error}</Notice> : null}
				</>
			) : failure ? null : (
				<Loading label={t("delegation.loading")} />
			)}
		</Dialog>
	);
}

function StatusBadge({ status }: Pick<DelegatedTask, "status">) {
	const { t } = useTranslation("chat");
	return <Badge tone={TASK_TONES[status]}>{t(`delegation.status.${status}`)}</Badge>;
}

function TaskRow({ task, onOpen }: { task: DelegatedTask; onOpen: (id: string) => void }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const act = async (action: () => Promise<void>, failed: string) => {
		setBusy(true);
		try {
			await keepFocusAfter(() => action().finally(() => setBusy(false)));
		} catch (cause) {
			showToast(withReason(failed, cause), "error");
		}
	};
	const canRerun = task.resumable && (task.status === "failed" || task.status === "cancelled");
	return (
		<ListRow
			nameActions={rowName(task.task)}
			data-task-id={task.task_id}
			data-status={task.status}
			title={
				<span className="line-clamp-2" {...cutTipAttributes(task.task)}>
					{task.task}
				</span>
			}
			badges={<StatusBadge status={task.status} />}
			meta={
				<span className="flex flex-wrap gap-x-2">
					{task.attempts > 1 ? <span>{t("delegation.attempt", { count: task.attempts })}</span> : null}
					<span>{task.model}</span>
				</span>
			}
			actions={
				<>
					<Button variant="ghost" size="sm" onClick={() => onOpen(task.task_id)}>
						{t("delegation.transcript")}
					</Button>
					{task.status === "running" ? (
						<Button
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void act(() => cancelTask(task.task_id), t("delegation.cancelFailed"))}
						>
							{t("delegation.cancel")}
						</Button>
					) : null}
					{canRerun ? (
						<Button
							variant="ghost"
							size="sm"
							disabled={busy}
							onClick={() => void act(() => rerunTask(task.task_id), t("delegation.rerunFailed"))}
						>
							{t("delegation.rerun")}
						</Button>
					) : null}
				</>
			}
		/>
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
	const failed = finished.filter((task) => task.status === "failed").length;
	const row = (task: (typeof tasks)[number]) => <TaskRow key={task.task_id} task={task} onOpen={setOpenTask} />;
	return (
		<div className="task-tray" data-testid="delegation-tray" data-running={running > 0}>
			<TrayButton
				icon="agent"
				texts="delegation"
				running={running}
				finished={finished.length}
				failed={failed}
				expanded={expanded}
				onToggle={() => setExpanded(!expanded)}
			/>
			{expanded ? (
				<div className="task-tray__list" data-testid="delegation-list">
					<List>{(running > 0 ? active : tasks).map(row)}</List>
					{running > 0 ? (
						<FinishedFold count={finished.length} label={t("delegation.finished", { count: finished.length })}>
							<List>{finished.map(row)}</List>
						</FinishedFold>
					) : null}
				</div>
			) : null}
			{openTask ? <TranscriptDialog taskId={openTask} onClose={() => setOpenTask(null)} /> : null}
		</div>
	);
}
