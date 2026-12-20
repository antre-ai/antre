// ── Background commands tray ────────────────────────────────
//
// A chip next to the run status at the end of the thread; it opens on the
// list of the session's background commands.

import { useEffect, useRef, useState } from "preact/hooks";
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
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { FinishedFold } from "./FinishedFold";
import { keepFocusAfter } from "./keep-focus-after";
import {
	fetchShellOutput,
	refreshShellTasks,
	type ShellOutput,
	type ShellTask,
	shellStatusTone,
	shellTasks,
	shellTrayRequest,
	stopShellTask,
	watchShellTasks,
} from "./shell-tasks";
import { TrayButton } from "./TrayButton";
import { TASK_TONES } from "./task-tones";
import { rowName } from "./transcript/tools/shared";

const OUTPUT_REFRESH_MS = 1500;
/** Output kept in the dialog; older text is dropped from the top. */
const MAX_SHOWN_CHARS = 200_000;

function StatusBadge({ task }: { task: ShellTask }) {
	const { t } = useTranslation("chat");
	return <Badge tone={TASK_TONES[shellStatusTone(task.status, task.exitCode)]}>{statusLabel(task, t)}</Badge>;
}

export function statusLabel(
	task: Pick<ShellTask, "status"> & { exitCode?: number | null },
	t: (key: string, options?: Record<string, unknown>) => string,
): string {
	if (task.status !== "exited") return t(`shellTasks.status.${task.status}`);
	if (task.exitCode === 0) return t("shellTasks.status.exited");
	return task.exitCode == null
		? t("shellTasks.status.failed")
		: t("shellTasks.status.exitedError", { code: task.exitCode });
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
	/** Null until the server has answered once: only then can it be empty. */
	const [text, setText] = useState<string | null>(null);
	const [failure, setFailure] = useState<string | null>(null);
	const [skipped, setSkipped] = useState(0);
	const next = useRef(0);
	const outputRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let alive = true;
		let timer = 0;
		const load = async () => {
			let slice: ShellOutput;
			try {
				slice = await fetchShellOutput(taskId, next.current);
			} catch (cause) {
				if (alive) setFailure(reasonOf(cause));
				return;
			}
			if (!alive) return;
			setFailure(null);
			if (slice.skipped && next.current === 0) setSkipped(slice.skipped);
			next.current = slice.next;
			setTask(slice.task);
			setText((before) => ((before ?? "") + slice.output).slice(-MAX_SHOWN_CHARS));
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
		const output = outputRef.current?.querySelector("pre");
		if (output) output.scrollTop = output.scrollHeight;
	}, [text]);
	const ended = !!task && task.status !== "running";
	const nothing = ended ? "shellTasks.emptyOutput" : "shellTasks.noOutput";
	return (
		<Dialog
			open
			onClose={onClose}
			title={t("shellTasks.dialogTitle")}
			subtitle={task ? <StatusBadge task={task} /> : undefined}
			size="lg"
		>
			{task ? (
				// Three lines: the output is what one comes to read.
				<CodeBlock
					label={t("shellTasks.command")}
					text={task.command}
					showLabel
					wrap
					className="shrink-0 max-h-[106px] max-md:max-h-32"
				/>
			) : null}
			{skipped > 0 ? <div className="text-xs text-ink-muted">{t("shellTasks.skipped")}</div> : null}
			{failure ? (
				<Notice compact tone="error" title={t("shellTasks.outputFailed")}>
					{failure}
				</Notice>
			) : null}
			{text === null ? (
				failure ? null : (
					<Loading label={t("shellTasks.loading")} />
				)
			) : (
				<div ref={outputRef}>
					<CodeBlock
						label={t("shellTasks.output")}
						text={text || t(nothing)}
						showLabel
						wrap
						copy={text !== ""}
						className="max-h-[60dvh]"
						data-testid="shell-task-output"
					/>
				</div>
			)}
			{task?.error ? <Notice tone="error">{task.error}</Notice> : null}
		</Dialog>
	);
}

function TaskRow({ task, onOpen }: { task: ShellTask; onOpen: (id: string) => void }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const stop = async () => {
		setBusy(true);
		try {
			await keepFocusAfter(() => stopShellTask(task.id).finally(() => setBusy(false)));
		} catch (cause) {
			showToast(withReason(t("shellTasks.stopFailed"), cause), "error");
		}
	};
	return (
		<ListRow
			nameActions={rowName(task.command)}
			data-task-id={task.id}
			data-status={task.status}
			title={
				<span className="line-clamp-2 font-code text-code-sm" {...cutTipAttributes(task.command)}>
					{task.command}
				</span>
			}
			onSelect={() => onOpen(task.id)}
			badges={<StatusBadge task={task} />}
			actions={
				<>
					<Button variant="ghost" size="sm" onClick={() => onOpen(task.id)}>
						{t("shellTasks.output")}
					</Button>
					{task.status === "running" ? (
						<Button variant="ghost" size="sm" disabled={busy} onClick={() => void stop()}>
							{t("shellTasks.stop")}
						</Button>
					) : null}
				</>
			}
		/>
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
	const failed = finished.filter((task) => shellStatusTone(task.status, task.exitCode) === "failed").length;
	const row = (task: (typeof tasks)[number]) => <TaskRow key={task.id} task={task} onOpen={setOpenTask} />;
	return (
		<div className="task-tray" data-testid="shell-task-tray" data-running={running > 0}>
			<TrayButton
				icon="terminal"
				texts="shellTasks"
				running={running}
				finished={finished.length}
				failed={failed}
				expanded={expanded}
				onToggle={() => setExpanded(!expanded)}
			/>
			{expanded ? (
				<div className="task-tray__list" data-testid="shell-task-list">
					<List>{(running > 0 ? active : tasks).map(row)}</List>
					{running > 0 ? (
						<FinishedFold count={finished.length} label={t("shellTasks.finished", { count: finished.length })}>
							<List>{finished.map(row)}</List>
						</FinishedFold>
					) : null}
				</div>
			) : null}
			{openTask ? <OutputDialog taskId={openTask} onClose={() => setOpenTask(null)} /> : null}
		</div>
	);
}
