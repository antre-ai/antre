// The scheduled jobs, and what one of them has done.

import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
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
	jobsError,
	loadChannelAccounts,
	loadHistory,
	loadSandboxImages,
	loadStatus,
	refreshJobs,
	runJob,
	runsHistory,
	startedJobs,
	useFreshJobs,
} from "./cron-store";

const RUNNING_REFRESH_MS = 5000;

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

function statusLine(): string {
	const status = cronStatus.value;
	if (!status) return t("common:status.loading");
	const parts = [
		status.running ? t("crons:status.running") : t("crons:status.stopped"),
		t("crons:status.jobs", { count: status.jobCount }),
		t("crons:status.enabled", { count: status.enabledCount }),
	];
	if (status.nextRunAtMs) parts.push(t("crons:status.next", { date: formatDateTime(status.nextRunAtMs) }));
	return parts.join(" · ");
}

function modelName(id: string | undefined): string {
	if (!id) return t("common:labels.serverDefaultModel");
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
		sandbox?.enabled === false ? t("crons:jobs.host") : place,
		payload?.kind === "agentTurn" ? modelName(payload.model) : "",
		payload?.deliver && payload.channel ? t("crons:jobs.sentTo", { channel: channelName(payload.channel) }) : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function JobStatusBadge({ job }: { job: CronJob }): VNode | null {
	if (startedJobs.value.has(job.id) || job.state?.runningAtMs) {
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
}

function CronJobRow({ job, onDelete }: CronJobRowProps): VNode {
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
				label: t("crons:jobs.run"),
				icon: "play",
				onSelect: () => void runJob(job),
			},
			{ id: "history", label: t("crons:jobs.history"), icon: "clock", onSelect: () => loadHistory(job) },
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

function RunHistory({ onClose }: { onClose: () => void }): VNode | null {
	const history = runsHistory.value;
	if (!history) return null;
	const title = t("crons:jobs.runHistoryTitle", { name: history.jobName });
	return (
		<Section title={title} actions={<IconButton icon="x" label={t("common:actions.close")} onClick={onClose} />}>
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
	// Nothing tells the page that a run the clock started is over.
	const isRunning = jobs.some((job) => job.state?.runningAtMs && !startedJobs.value.has(job.id));
	useEffect(() => {
		if (!isRunning) return;
		const timer = setInterval(refreshJobs, RUNNING_REFRESH_MS);
		return () => clearInterval(timer);
	}, [isRunning]);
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
		}
		refreshJobs();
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
	return (
		<Page>
			<PageHeader
				title={t("crons:jobs.title")}
				subtitle={statusLine()}
				actions={jobs.length > 0 ? addButton : undefined}
			/>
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
							<CronJobRow key={job.id} job={job} onDelete={(gone) => void onDelete(gone)} />
						))}
					</List>
				) : (
					<EmptyState icon="clock" title={t("crons:jobs.noCronJobs")} action={addButton}>
						{t("crons:jobs.noCronJobsHint")}
					</EmptyState>
				)}
			</div>
			<RunHistory onClose={closeHistory} />
		</Page>
	);
}
