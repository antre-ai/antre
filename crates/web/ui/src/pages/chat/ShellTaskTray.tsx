// ── Background commands tray ────────────────────────────────
//
// A chip next to the run status at the end of the thread; it opens on the
// list of the session's background commands.

import { useEffect, useRef, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { sessionStore } from "../../stores/session-store";
import { copyToClipboard, showToast } from "../../ui";
import { FinishedFold } from "./FinishedFold";
import {
	fetchShellOutput,
	refreshShellTasks,
	type ShellTask,
	shellStatusTone,
	shellTasks,
	shellTrayRequest,
	stopShellTask,
	watchShellTasks,
} from "./shell-tasks";

const OUTPUT_REFRESH_MS = 1500;
/** Output kept in the dialog; older text is dropped from the top. */
const MAX_SHOWN_CHARS = 200_000;

function statusClass(task: ShellTask): string {
	return shellStatusTone(task.status, task.exitCode);
}

export function statusLabel(
	task: Pick<ShellTask, "status"> & { exitCode?: number | null },
	t: (key: string, options?: Record<string, unknown>) => string,
): string {
	if (task.status === "exited") return t("shellTasks.status.exited", { code: task.exitCode ?? -1 });
	return t(`shellTasks.status.${task.status}`);
}

interface OutputDialogProps {
	taskId: string;
	onClose: () => void;
}

function OutputDialog({ taskId, onClose }: OutputDialogProps) {
	const { t } = useTranslation("chat");
	const [task, setTask] = useState<ShellTask | null>(
		() => shellTasks.value.find((entry) => entry.id === taskId) ?? null,
	);
	const [text, setText] = useState("");
	const [skipped, setSkipped] = useState(0);
	const next = useRef(0);
	const bodyRef = useRef<HTMLPreElement>(null);
	useEffect(() => {
		let alive = true;
		let timer = 0;
		const load = async () => {
			const slice = await fetchShellOutput(taskId, next.current);
			if (!(alive && slice)) return;
			if (slice.skipped && next.current === 0) setSkipped(slice.skipped);
			next.current = slice.next;
			setTask(slice.task);
			if (slice.output) setText((before) => (before + slice.output).slice(-MAX_SHOWN_CHARS));
			if (slice.task.status !== "running" && timer) {
				window.clearInterval(timer);
				timer = 0;
			}
		};
		timer = window.setInterval(() => void load(), OUTPUT_REFRESH_MS);
		void load();
		return () => {
			alive = false;
			if (timer) window.clearInterval(timer);
		};
	}, [taskId]);
	useEffect(() => {
		const body = bodyRef.current;
		if (body) body.scrollTop = body.scrollHeight;
	}, [text]);
	return (
		<div className="provider-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("shellTasks.dialogTitle")}>
			<div className="provider-modal delegation-dialog">
				<div className="provider-modal-header">
					<div className="provider-item-name flex items-center gap-2">
						<span className="an-i an-i--sm an-i-terminal" aria-hidden="true" />
						{t("shellTasks.dialogTitle")}
						{task ? (
							<span className={`delegation-status delegation-status-${statusClass(task)}`}>{statusLabel(task, t)}</span>
						) : null}
					</div>
					<button type="button" className="provider-btn provider-btn-secondary provider-btn-sm" onClick={onClose}>
						{t("shellTasks.close")}
					</button>
				</div>
				<div className="provider-modal-body delegation-dialog-body">
					{task ? (
						<section className="shell-task-section" aria-label={t("shellTasks.command")}>
							<div className="shell-task-section-head">
								<span className="an-label">{t("shellTasks.command")}</span>
								<button
									type="button"
									className="msg-action-btn"
									title={t("shellTasks.copyCommand")}
									aria-label={t("shellTasks.copyCommand")}
									onClick={() => void copyToClipboard(task.command, t("shellTasks.copied"))}
								>
									<span className="icon icon-sm icon-copy" aria-hidden="true" />
								</button>
							</div>
							<pre className="shell-task-command-full" data-testid="shell-task-command">
								{task.command}
							</pre>
						</section>
					) : null}
					<span className="an-label">{t("shellTasks.output")}</span>
					{skipped > 0 ? <div className="text-xs text-[var(--muted)]">{t("shellTasks.skipped")}</div> : null}
					<pre
						ref={bodyRef}
						className="m-0 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words text-xs font-mono"
						data-testid="shell-task-output"
					>
						{text || (task ? t("shellTasks.noOutput") : t("shellTasks.loading"))}
					</pre>
					{task?.error ? <div className="delegation-error">{task.error}</div> : null}
				</div>
			</div>
		</div>
	);
}

function TaskRow({ task, onOpen }: { task: ShellTask; onOpen: (id: string) => void }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const stop = async () => {
		setBusy(true);
		const ok = await stopShellTask(task.id);
		setBusy(false);
		if (!ok) showToast(t("shellTasks.stopFailed"), "error");
	};
	return (
		<div className="delegation-row" data-task-id={task.id} data-status={task.status}>
			<span className={`delegation-status delegation-status-${statusClass(task)}`}>{statusLabel(task, t)}</span>
			<button
				type="button"
				className="delegation-task shell-task-command"
				title={task.command}
				onClick={() => onOpen(task.id)}
			>
				{task.command}
			</button>
			<button type="button" className="queued-action" onClick={() => onOpen(task.id)}>
				{t("shellTasks.output")}
			</button>
			{task.status === "running" ? (
				<button type="button" className="queued-action" disabled={busy} onClick={() => void stop()}>
					{t("shellTasks.stop")}
				</button>
			) : null}
		</div>
	);
}

export function ShellTaskTray() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const tasks = shellTasks.value;
	const [expanded, setExpanded] = useState(false);
	const [openTask, setOpenTask] = useState<string | null>(null);
	useEffect(() => watchShellTasks(), []);
	useEffect(() => {
		void refreshShellTasks(sessionKey);
	}, [sessionKey]);
	const request = shellTrayRequest.value;
	useEffect(() => {
		if (!request) return;
		setExpanded(true);
		setOpenTask(request.taskId);
	}, [request]);
	if (tasks.length === 0) return null;
	const active = tasks.filter((task) => task.status === "running");
	const finished = tasks.filter((task) => task.status !== "running");
	const running = active.length;
	const row = (task: (typeof tasks)[number]) => <TaskRow key={task.id} task={task} onOpen={setOpenTask} />;
	return (
		<div className="shell-task-chip" data-testid="shell-task-tray" data-running={running > 0}>
			<button
				type="button"
				className="shell-task-chip-btn"
				aria-expanded={expanded}
				onClick={() => setExpanded(!expanded)}
			>
				<span className="an-i an-i--sm an-i-terminal" aria-hidden="true" />
				<span>
					{running > 0
						? t("shellTasks.summaryRunning", { count: running })
						: t("shellTasks.summary", { count: tasks.length })}
				</span>
				<span className={`an-i an-i--sm ${expanded ? "an-i-chevron-down" : "an-i-chevron-right"}`} aria-hidden="true" />
			</button>
			{expanded ? (
				<div className="shell-task-list">
					{(running > 0 ? active : tasks).map(row)}
					{running > 0 ? (
						<FinishedFold count={finished.length} label={t("shellTasks.finished", { count: finished.length })}>
							{finished.map(row)}
						</FinishedFold>
					) : null}
				</div>
			) : null}
			{openTask ? <OutputDialog taskId={openTask} onClose={() => setOpenTask(null)} /> : null}
		</div>
	);
}
