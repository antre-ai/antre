// The scheduled jobs, and what one of them has done.

import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { DeletedAccountNotice } from "../../components/AccountSelect";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { Switch } from "../../components/ui/Checkbox";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDateTime, formatNumber } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useRowFocus } from "../../row-focus";
import { refusalReason } from "../../rpc-error";
import { modelStore } from "../../stores/model-store";
import { showToast } from "../../ui";
import { RunList, RunStatusBadge } from "./CronRuns";
import {
	type CronJob,
	type CronSchedule,
	channelAccounts,
	cronJobs,
	cronStatus,
	editedJob,
	isJobRunning,
	jobsError,
	loadChannelAccounts,
	loadHistory,
	loadSandboxImages,
	loadStatus,
	type RunsHistory,
	refreshJobs,
	runJob,
	runsHistory,
	useFreshJobs,
	useRunWatch,
} from "./cron-store";

function formatSchedule(schedule: CronSchedule): string {
	if (schedule.kind === "at") return t("crons:status.at", { date: formatDateTime(schedule.at_ms) });
	if (schedule.kind === "every") {
		const ms = schedule.every_ms ?? 0;
		if (ms >= 3600000) return t("crons:status.everyH", { value: formatNumber(ms / 3600000) });
		if (ms >= 60000) return t("crons:status.everyM", { value: formatNumber(ms / 60000) });
		return t("crons:status.everyS", { value: formatNumber(ms / 1000) });
	}
	if (schedule.kind === "cron") return (schedule.expr ?? "") + (schedule.tz ? ` (${schedule.tz})` : "");
	return JSON.stringify(schedule);
}

function statusLine(): string | undefined {
	const status = cronStatus.value;
	if (!status) return jobsError.value ? undefined : t("common:status.loading");
	const parts = [
		status.running ? t("crons:status.running") : t("crons:status.stopped"),
		t("crons:status.jobs", { count: status.jobCount }),
		t("crons:status.enabled", { count: status.enabledCount }),
	];
	if (status.nextRunAtMs) parts.push(t("crons:status.next", { date: formatDateTime(status.nextRunAtMs) }));
	return parts.join(" · ");
}

function modelName(id: string | undefined): string {
	if (!id) return t("crons:jobs.defaultModel");
	return modelStore.models.value.find((model) => model.id === id)?.displayName || id;
}

function channelName(id: string): string {
	return channelAccounts.value.find((channel) => channel.account_id === id)?.name || id;
}

/** Where it runs, with which model, and where the answer goes. */
function jobFacts(job: CronJob): string {
	const { payload, sandbox } = job;
	const sandboxName = t("crons:heartbeat.sandboxTitle");
	const place = sandbox?.image ? `${sandboxName} (${sandbox.image})` : sandboxName;
	return [
		sandbox?.enabled === false ? t("crons:jobs.thisMachine") : place,
		payload?.kind === "agentTurn" ? modelName(payload.model) : "",
		payload?.deliver && payload.channel ? t("crons:jobs.sentTo", { channel: channelName(payload.channel) }) : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function JobStatusBadge({ job }: { job: CronJob }): VNode | null {
	if (isJobRunning(job)) {
		return (
			<Badge tone="agent" dot="live">
				{t("crons:jobs.statusRunning")}
			</Badge>
		);
	}
	return job.state?.lastStatus ? <RunStatusBadge status={job.state.lastStatus} /> : null;
}

async function switchJob(job: CronJob, enabled: boolean): Promise<void> {
	const res = await sendRpc("cron.update", { id: job.id, patch: { enabled } });
	if (!res?.ok) {
		showToast(t("crons:jobs.updateFailed", { name: job.name, error: refusalReason(res?.error) }), "error");
	}
	refreshJobs();
}

interface CronJobRowProps {
	job: CronJob;
	onDelete: (job: CronJob) => void;
	onHistory: (job: CronJob) => void;
}

function CronJobRow({ job, onDelete, onHistory }: CronJobRowProps): VNode {
	const menu: MenuSpec = {
		label: t("chat:a11y.actionsFor", { name: job.name }),
		items: [
			{
				id: "edit",
				label: t("crons:jobs.edit"),
				icon: "edit",
				onSelect: () => {
					editedJob.value = job;
				},
			},
			{
				id: "run",
				label: t("crons:heartbeat.runNow"),
				icon: "play",
				// The server would start it a second time.
				disabled: isJobRunning(job),
				onSelect: () => void runJob(job),
			},
			{ id: "history", label: t("crons:jobs.history"), icon: "clock", onSelect: () => onHistory(job) },
			{
				id: "delete",
				label: t("common:actions.delete"),
				icon: "trash",
				danger: true,
				onSelect: () => onDelete(job),
			},
		],
	};
	return (
		<ListRow
			data-job-id={job.id}
			title={job.name}
			badges={<JobStatusBadge job={job} />}
			meta={
				<>
					<div className="text-ink">
						{formatSchedule(job.schedule)}
						{job.state?.nextRunAtMs
							? ` · ${t("crons:status.next", { date: formatDateTime(job.state.nextRunAtMs) })}`
							: null}
					</div>
					<div>{jobFacts(job)}</div>
				</>
			}
			actions={
				<>
					<Switch
						label={t("crons:jobs.enabledNamed", { name: job.name })}
						hideLabel
						checked={job.enabled}
						onChange={(enabled) => void switchJob(job, enabled)}
					/>
					<MenuButton label={menu.label} getMenu={() => menu} />
				</>
			}
		>
			{job.accountRemovedLabel ? <DeletedAccountNotice name={job.accountRemovedLabel} /> : null}
		</ListRow>
	);
}

const HISTORY_ID = "cronRunHistory";

interface RunHistoryProps {
	history: RunsHistory;
	onClose: () => void;
}

function RunHistory({ history, onClose }: RunHistoryProps): VNode {
	const title = t("crons:jobs.runHistoryTitle", { name: history.jobName });
	const isWaiting = !(history.runs || history.error);

	// It opens under the whole list, which may be longer than the screen.
	useLayoutEffect(() => document.getElementById(HISTORY_ID)?.focus({ preventScroll: true }), []);
	useLayoutEffect(() => {
		// Again when the runs give it its height, unless the user has gone elsewhere.
		const section = document.getElementById(HISTORY_ID);
		if (section === document.activeElement) section?.scrollIntoView({ block: "start" });
	}, [isWaiting]);

	return (
		<Section
			id={HISTORY_ID}
			tabIndex={-1}
			title={title}
			actions={<IconButton icon="x" label={t("common:actions.close")} onClick={onClose} />}
		>
			<RunList
				label={title}
				runs={history.runs}
				error={history.error}
				onRetry={() => loadHistory({ id: history.jobId, name: history.jobName })}
			/>
		</Section>
	);
}

export function CronJobsPanel(): VNode {
	useFreshJobs();
	useEffect(() => {
		loadStatus();
		loadSandboxImages();
		loadChannelAccounts();
	}, []);
	const jobs = cronJobs.value.filter((job) => !job.system);
	useRunWatch(jobs);
	const [historiesOpened, setHistoriesOpened] = useState(0);
	const { listRef, leaving } = useRowFocus(jobs.map((job) => job.id));

	async function onDelete(job: CronJob): Promise<void> {
		const yes = await confirmAction({
			title: t("crons:status.deleteConfirm", { name: job.name }),
			text: t("crons:status.deleteConfirmText"),
			confirmLabel: t("crons:status.deleteJob"),
			tone: "danger",
		});
		if (!yes) return;
		leaving(job.id);
		const res = await sendRpc("cron.remove", { id: job.id });
		if (!res?.ok) {
			showToast(t("crons:jobs.deleteFailed", { name: job.name, error: refusalReason(res?.error) }), "error");
		} else if (runsHistory.value?.jobId === job.id) {
			runsHistory.value = null;
		}
		refreshJobs();
	}

	function openHistory(job: CronJob): void {
		loadHistory(job);
		setHistoriesOpened(historiesOpened + 1);
	}

	function closeHistory(): void {
		const id = runsHistory.value?.jobId ?? "";
		runsHistory.value = null;
		listRef.current
			?.querySelector<HTMLElement>(`[data-job-id="${CSS.escape(id)}"] button[aria-haspopup="menu"]`)
			?.focus();
	}

	const addButton = (
		<Button
			variant="primary"
			icon="plus"
			onClick={() => {
				editedJob.value = "new";
			}}
		>
			{t("crons:jobs.addJob")}
		</Button>
	);
	// After a failure, no job on screen does not mean that there is none.
	const isEmpty = jobs.length === 0 && !jobsError.value;
	return (
		<Page scrolls>
			<PageHeader title={t("crons:jobs.title")} subtitle={statusLine()} actions={isEmpty ? undefined : addButton} />
			{jobsError.value ? (
				<Notice
					tone="error"
					actions={
						<Button size="sm" onClick={refreshJobs}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{jobsError.value}
				</Notice>
			) : null}
			<div ref={listRef}>
				{jobs.length > 0 ? (
					<List label={t("crons:jobs.title")}>
						{jobs.map((job) => (
							<CronJobRow key={job.id} job={job} onDelete={(gone) => void onDelete(gone)} onHistory={openHistory} />
						))}
					</List>
				) : null}
				{isEmpty ? (
					<EmptyState icon="clock" title={t("crons:jobs.noCronJobs")} action={addButton}>
						{t("crons:jobs.noCronJobsHint")}
					</EmptyState>
				) : null}
			</div>
			{runsHistory.value ? (
				<RunHistory key={historiesOpened} history={runsHistory.value} onClose={closeHistory} />
			) : null}
		</Page>
	);
}
