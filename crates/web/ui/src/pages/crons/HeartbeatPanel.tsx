// The heartbeat: a check-in the agent runs at intervals.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { Checkbox, Switch } from "../../components/ui/Checkbox";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SelectField, type SelectOption } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { refresh as refreshGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { models as modelsSig } from "../../stores/model-store";
import { Moment, RunList, RunStatusBadge } from "./CronRuns";
import {
	type CronJob,
	cronJobs,
	findHeartbeatJob,
	type HeartbeatConfig,
	heartbeatConfig,
	heartbeatRuns,
	heartbeatStatus,
	loadHeartbeatRuns,
	loadHeartbeatStatus,
	loadJobs,
	loadSandboxImages,
	loadStatus,
	useFreshJobs,
} from "./cron-store";
import { SandboxImageField } from "./SandboxImageField";

const TIMEZONES = [
	["UTC", "UTC"],
	["America/New_York", "America/New_York (EST/EDT)"],
	["America/Chicago", "America/Chicago (CST/CDT)"],
	["America/Denver", "America/Denver (MST/MDT)"],
	["America/Los_Angeles", "America/Los_Angeles (PST/PDT)"],
	["Europe/London", "Europe/London (GMT/BST)"],
	["Europe/Paris", "Europe/Paris (CET/CEST)"],
	["Europe/Berlin", "Europe/Berlin (CET/CEST)"],
	["Asia/Tokyo", "Asia/Tokyo (JST)"],
	["Asia/Shanghai", "Asia/Shanghai (CST)"],
	["Asia/Singapore", "Asia/Singapore (SGT)"],
	["Australia/Sydney", "Australia/Sydney (AEST/AEDT)"],
];

/** What the form holds: the saved settings as texts. `enabled` is not here, its switch applies at once. */
interface HeartbeatDraft {
	every: string;
	model: string;
	account: string;
	prompt: string;
	ackMaxChars: string;
	deliver: boolean;
	channel: string;
	chatId: string;
	start: string;
	end: string;
	timezone: string;
	sandboxed: boolean;
	sandboxImage: string;
}

function draftOf(config: HeartbeatConfig): HeartbeatDraft {
	const hours = config.active_hours;
	return {
		every: config.every || "30m",
		model: config.model || "",
		account: config.account || "",
		prompt: config.prompt || "",
		ackMaxChars: String(config.ack_max_chars || 300),
		deliver: config.deliver === true,
		channel: config.channel || "",
		chatId: config.to || "",
		start: hours?.start || "08:00",
		// A time field cannot hold 24:00.
		end: !hours?.end || hours.end === "24:00" ? "23:59" : hours.end,
		timezone: hours?.timezone || "local",
		sandboxed: config.sandbox_enabled !== false,
		sandboxImage: config.sandbox_image || "",
	};
}

/**
 * `heartbeat.update` merges what it gets onto the settings in effect, and JSON drops what is
 * undefined: an emptied field goes out as null.
 */
function configOf(draft: HeartbeatDraft, enabled: boolean, account: string): HeartbeatConfig {
	return {
		enabled,
		every: draft.every.trim() || "30m",
		model: draft.model || null,
		account: account || null,
		prompt: draft.prompt.trim() || null,
		ack_max_chars: parseInt(draft.ackMaxChars, 10) || 300,
		deliver: draft.deliver,
		channel: draft.channel.trim() || null,
		to: draft.chatId.trim() || null,
		active_hours: {
			start: draft.start.trim() || "08:00",
			end: draft.end.trim() || "24:00",
			timezone: draft.timezone,
		},
		sandbox_enabled: draft.sandboxed,
		sandbox_image: draft.sandboxImage || null,
	};
}

function runBlockedReason(config: HeartbeatConfig, promptSource: string, job: CronJob | null): string | null {
	if (config.enabled === false) return t("crons:status.hbDisabled");
	if (promptSource === "default") return t("crons:status.hbNoPrompt");
	if (!job) return t("crons:status.hbNoJob");
	return null;
}

function timezoneOptions(chosen: string): SelectOption[] {
	const options = [
		{
			value: "local",
			label: t("crons:heartbeat.timezoneLocal", { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }),
		},
		...TIMEZONES.map(([value, label]) => ({ value, label })),
	];
	// antre.toml takes any zone: one that is not in the list keeps its place, and saving leaves it alone.
	if (!options.some(({ value }) => value === chosen)) options.push({ value: chosen, label: chosen });
	return options;
}

function promptSourceText(source: string): string {
	if (source === "config") return t("crons:heartbeat.promptSourceConfig");
	if (source === "heartbeat_md") return t("crons:heartbeat.promptSourceMd");
	return t("crons:heartbeat.promptSourceDefault");
}

function HeartbeatJobStatus({ job }: { job: CronJob }): VNode {
	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
			<Badge tone={job.enabled ? "ok" : "neutral"}>
				{job.enabled ? t("crons:jobs.headerEnabled") : t("common:status.disabled")}
			</Badge>
			{job.state?.lastStatus ? (
				<span className="inline-flex items-center gap-2">
					<span className="text-ink-muted">{t("crons:heartbeat.lastLabel")}</span>
					<RunStatusBadge status={job.state.lastStatus} />
				</span>
			) : null}
			{job.state?.nextRunAtMs ? (
				<span className="inline-flex items-center gap-2">
					<span className="text-ink-muted">{t("crons:heartbeat.nextLabel")}</span>
					<Moment at={job.state.nextRunAtMs} />
				</span>
			) : null}
		</div>
	);
}

function HeartbeatSettings(): VNode {
	const config = heartbeatConfig.value;
	const [draft, setDraft] = useState(() => draftOf(config));
	const [switching, setSwitching] = useState(false);
	const [running, setRunning] = useState(false);
	const { saving, saved, setSaving, flashSaved } = useSaveState();
	const enabled = config.enabled !== false;
	const promptSource = heartbeatStatus.value?.promptSource || "default";
	const job = findHeartbeatJob();
	const blockedReason = runBlockedReason(config, promptSource, job);
	// Only `cron.list` says that the account was deleted: it then counts as Automatic, so saving clears it.
	const deletedAccount = cronJobs.value.find((other) => other.name === "__heartbeat__")?.accountRemovedLabel || "";
	const account = deletedAccount && draft.account === (config.account || "") ? "" : draft.account;

	function change(patch: Partial<HeartbeatDraft>): void {
		setDraft((current) => ({ ...current, ...patch }));
	}

	async function update(next: HeartbeatConfig): Promise<boolean> {
		const res = await sendRpc("heartbeat.update", next);
		if (!res?.ok) return false;
		heartbeatConfig.value = next;
		refreshGon();
		loadHeartbeatStatus();
		loadJobs();
		loadStatus();
		return true;
	}

	async function onSave(event: Event): Promise<void> {
		event.preventDefault();
		const next = configOf(draft, enabled, account);
		setSaving(true);
		const done = await update(next);
		setSaving(false);
		if (!done) return;
		// What was typed while it was saving stays.
		setDraft((current) => (current === draft ? draftOf(next) : current));
		flashSaved();
	}

	async function onSwitch(on: boolean): Promise<void> {
		setSwitching(true);
		await update({ ...config, enabled: on });
		setSwitching(false);
	}

	async function onRunNow(): Promise<void> {
		setRunning(true);
		await sendRpc("heartbeat.run", {});
		setRunning(false);
		loadHeartbeatStatus();
		loadHeartbeatRuns();
		loadJobs();
		loadStatus();
	}

	return (
		<Page width="narrow">
			<PageHeader
				title={t("crons:sidebar.heartbeat")}
				subtitle={t("crons:heartbeat.description")}
				actions={
					<>
						<Switch
							label={t("crons:heartbeat.enable")}
							checked={enabled}
							busy={switching}
							onChange={(on) => void onSwitch(on)}
						/>
						<Button
							icon="play"
							busy={running}
							disabledReason={blockedReason ?? undefined}
							onClick={() => void onRunNow()}
						>
							{running ? t("crons:heartbeat.running") : t("crons:heartbeat.runNow")}
						</Button>
					</>
				}
			/>
			{blockedReason ? (
				<Notice tone="info" title={t("crons:heartbeat.inactiveLabel")}>
					{blockedReason}
				</Notice>
			) : null}
			{job ? <HeartbeatJobStatus job={job} /> : null}

			<form noValidate className="flex flex-col gap-6" onSubmit={(event) => void onSave(event)}>
				<Section title={t("crons:heartbeat.scheduleTitle")}>
					<TextField
						label={t("crons:heartbeat.intervalLabel")}
						placeholder="30m"
						value={draft.every}
						onInput={(every) => change({ every })}
					/>
					<ModelAccountSelect
						label={t("crons:heartbeat.modelLabel")}
						models={modelsSig.value}
						model={draft.model}
						account={account}
						deletedAccount={deletedAccount}
						onChange={(model, next) => change({ model, account: next })}
						accountFieldId="heartbeatAccount"
						valueKind="slug"
					/>
				</Section>

				<Section title={t("crons:heartbeat.promptTitle")}>
					<TextAreaField
						label={t("crons:heartbeat.customPromptLabel")}
						hint={<RichText text={t("crons:heartbeat.customPromptHintRich")} />}
						placeholder={t("crons:heartbeat.customPromptPlaceholder")}
						value={draft.prompt}
						onInput={(prompt) => change({ prompt })}
					/>
					<p className="m-0 an-type-small text-ink-muted">
						{t("crons:heartbeat.promptSourceLabel")} <span className="text-ink">{promptSourceText(promptSource)}</span>
					</p>
					<TextField
						type="number"
						min="50"
						label={t("crons:heartbeat.maxResponseCharsLabel")}
						value={draft.ackMaxChars}
						onInput={(ackMaxChars) => change({ ackMaxChars })}
					/>
				</Section>

				<Section title={t("crons:jobs.delivery")} hint={t("crons:heartbeat.deliveryHint")}>
					<Checkbox
						label={t("crons:heartbeat.deliverToChannel")}
						checked={draft.deliver}
						onChange={(deliver) => change({ deliver })}
					/>
					<div className="grid gap-4 sm:grid-cols-2">
						<TextField
							label={t("crons:jobs.channelAccount")}
							placeholder="my-bot"
							value={draft.channel}
							onInput={(channel) => change({ channel })}
						/>
						<TextField
							label={t("crons:jobs.chatId")}
							placeholder="123456789"
							value={draft.chatId}
							onInput={(chatId) => change({ chatId })}
						/>
					</div>
					<p className="m-0 an-type-small text-ink-muted">{t("crons:heartbeat.deliveryRequired")}</p>
				</Section>

				<Section title={t("crons:heartbeat.activeHoursTitle")} hint={t("crons:heartbeat.activeHoursDescription")}>
					<div className="grid gap-4 grid-cols-2">
						<TextField
							type="time"
							label={t("crons:heartbeat.startLabel")}
							value={draft.start}
							onInput={(start) => change({ start })}
						/>
						<TextField
							type="time"
							label={t("crons:heartbeat.endLabel")}
							value={draft.end}
							onInput={(end) => change({ end })}
						/>
					</div>
					<SelectField
						label={t("crons:heartbeat.timezoneLabel")}
						value={draft.timezone}
						onChange={(timezone) => change({ timezone })}
						options={timezoneOptions(draft.timezone)}
					/>
				</Section>

				<Section title={t("crons:heartbeat.sandboxTitle")} hint={t("crons:heartbeat.sandboxDescription")}>
					<Checkbox
						label={t("crons:heartbeat.enableSandbox")}
						checked={draft.sandboxed}
						onChange={(sandboxed) => change({ sandboxed })}
					/>
					<SandboxImageField value={draft.sandboxImage} onChange={(sandboxImage) => change({ sandboxImage })} />
				</Section>

				<Section title={t("crons:heartbeat.recentRunsTitle")}>
					<RunList label={t("crons:heartbeat.recentRunsTitle")} runs={heartbeatRuns.value} />
				</Section>

				<div>
					<SaveButton type="submit" saving={saving} saved={saved} />
				</div>
			</form>
		</Page>
	);
}

export function HeartbeatPanel(): VNode {
	useEffect(() => {
		loadHeartbeatStatus();
		loadSandboxImages();
		loadHeartbeatRuns();
	}, []);
	useFreshJobs();
	return <HeartbeatSettings />;
}
