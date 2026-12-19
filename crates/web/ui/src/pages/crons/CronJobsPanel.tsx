// The scheduled jobs, and what one of them has done.

import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { DeletedAccountNotice } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { Switch } from "../../components/ui/Checkbox";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDateTime, formatNumber } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useRowFocus } from "../../row-focus";
import { Moment, RunList, RunStatusBadge } from "./CronRuns";
import {
	type CronJob,
	type CronRun,
	type CronSchedule,
	cronJobs,
	cronStatus,
	editedJob,
	loadChannelAccounts,
	loadJobs,
	loadSandboxImages,
	loadStatus,
	runsHistory,
	useFreshJobs,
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

function statusLine(): string {
	const status = cronStatus.value;
	if (!status) return t("common:status.loading");
	const parts = [
		status.running ? t("crons:status.running") : t("crons:status.stopped"),
		t("crons:status.jobs", { count: status.jobCount }),
		t("crons:status.enabled", { count: status.enabledCount }),
	];
	if (status.nextRunAtMs) parts.push(t("crons:status.next", { date: formatDateTime(status.nextRunAtMs) }));
	return parts.join(" • ");
}

/** Where it runs, with which model, and where the answer goes. */
function jobFacts(job: CronJob): string {
	const { payload, sandbox } = job;
	const sandboxName = t("crons:heartbeat.sandboxTitle");
	const place = sandbox?.image ? `${sandboxName} (${sandbox.image})` : sandboxName;
	return [
		sandbox?.enabled === false ? t("crons:jobs.host") : place,
		payload?.kind === "agentTurn" ? payload.model || t("common:labels.serverDefaultModel") : "",
		payload?.deliver && payload.channel ? `\u2192 ${payload.channel}` : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function refreshJobs(): void {
	loadJobs();
	loadStatus();
}

function showHistory(job: CronJob): void {
	runsHistory.value = { jobId: job.id, jobName: job.name, runs: null };
	sendRpc("cron.runs", { id: job.id }).then((res) => {
		if (res?.ok) runsHistory.value = { jobId: job.id, jobName: job.name, runs: (res.payload as CronRun[]) || [] };
	});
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
				onSelect: () => {
					sendRpc("cron.run", { id: job.id, force: true }).then(refreshJobs);
				},
			},
			{ id: "history", label: t("crons:jobs.history"), icon: "clock", onSelect: () => showHistory(job) },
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
			badges={job.state?.lastStatus ? <RunStatusBadge status={job.state.lastStatus} /> : null}
			meta={
				<>
					<div className="text-ink">
						{formatSchedule(job.schedule)}
						{job.state?.nextRunAtMs ? (
							<>
								{" · "}
								{t("crons:heartbeat.nextLabel")} <Moment at={job.state.nextRunAtMs} />
							</>
						) : null}
					</div>
					<div>{jobFacts(job)}</div>
				</>
			}
			actions={
				<>
					<Switch
						label={t("crons:jobs.headerEnabled")}
						hideLabel
						checked={job.enabled}
						onChange={(enabled) => {
							sendRpc("cron.update", { id: job.id, patch: { enabled } }).then(refreshJobs);
						}}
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
			<RunList label={title} runs={history.runs} />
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
	const { listRef, leaving } = useRowFocus(jobs.map((job) => job.id));

	async function onDelete(job: CronJob): Promise<void> {
		const yes = await confirmAction({
			title: t("crons:status.deleteConfirm", { name: job.name }),
			confirmLabel: t("common:actions.delete"),
			tone: "danger",
		});
		if (!yes) return;
		leaving(job.id);
		sendRpc("cron.remove", { id: job.id }).then(refreshJobs);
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
			<div ref={listRef}>
				{jobs.length > 0 ? (
					<List label={t("crons:jobs.title")}>
						{jobs.map((job) => (
							<CronJobRow key={job.id} job={job} onDelete={(gone) => void onDelete(gone)} />
						))}
					</List>
				) : (
					<EmptyState icon="clock" title={t("crons:jobs.noCronJobs")} action={addButton} />
				)}
			</div>
			<RunHistory onClose={closeHistory} />
		</Page>
	);
}
