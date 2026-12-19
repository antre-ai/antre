// The heartbeat: a check-in the agent runs at intervals.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions, PageHeader } from "../../components/ui/Card";
import { Checkbox, Switch } from "../../components/ui/Checkbox";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SelectField, type SelectOption } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { refresh as refreshGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import { models as modelsSig } from "../../stores/model-store";
import { showToast } from "../../ui";
import { Moment, RunList, RunStatusBadge } from "./CronRuns";
import {
	type CronJob,
	channelAccounts,
	cronJobs,
	findHeartbeatJob,
	type HeartbeatConfig,
	type HeartbeatStatusInfo,
	heartbeatConfig,
	heartbeatRuns,
	heartbeatStatus,
	loadChannelAccounts,
	loadHeartbeatRuns,
	loadHeartbeatStatus,
	loadSandboxImages,
	RUN_TIMEOUT_MS,
	refreshJobs,
	useFreshJobs,
} from "./cron-store";
import { browserTimezone } from "./job-draft";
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

function promptSourceOf(status: HeartbeatStatusInfo | null): string {
	return status?.promptSource || "default";
}

type HeartbeatField = "every" | "channel" | "chatId";

interface HeartbeatProblem {
	field: HeartbeatField;
	text: string;
}

/** The first wrong field, in the order of the form. The server takes an interval it cannot read, and uses 30 minutes. */
function problemOf(draft: HeartbeatDraft, config: HeartbeatConfig): HeartbeatProblem | null {
	const every = draft.every.trim();
	if (every && every !== config.every && !/^[1-9]\d*\s*[smh]$/.test(every)) {
		return { field: "every", text: t("crons:heartbeat.intervalWrong") };
	}
	if (!draft.deliver) return null;
	if (!draft.channel.trim()) return { field: "channel", text: t("crons:jobs.channelRequired") };
	return draft.chatId.trim() ? null : { field: "chatId", text: t("crons:jobs.chatIdRequired") };
}

function runBlockedReason(config: HeartbeatConfig, job: CronJob | null): string | null {
	if (config.enabled === false) return t("crons:status.hbDisabled");
	const status = heartbeatStatus.value;
	// Not known yet, which is not a reason.
	if (!status) return null;
	if (promptSourceOf(status) === "default") return t("crons:status.hbNoPrompt");
	if (!job) return t("crons:status.hbNoJob");
	return null;
}

function timezoneOptions(chosen: string): SelectOption[] {
	const options = [
		{
			value: "local",
			label: t("crons:heartbeat.timezoneLocal", { tz: browserTimezone() }),
		},
		...TIMEZONES.map(([value, label]) => ({ value, label })),
	];
	// antre.toml takes any zone: one that is not in the list keeps its place, and saving leaves it alone.
	if (!options.some(({ value }) => value === chosen)) options.push({ value: chosen, label: chosen });
	return options;
}

/** What the last run gave, and when the next one is. */
function HeartbeatJobStatus({ job }: { job: CronJob | null }): VNode | null {
	const { lastStatus, nextRunAtMs } = job?.state ?? {};
	if (!(lastStatus || nextRunAtMs)) return null;
	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
			{lastStatus ? (
				<span className="inline-flex items-center gap-2">
					<span className="text-ink-muted">{t("crons:heartbeat.lastLabel")}</span>
					<RunStatusBadge status={lastStatus} />
				</span>
			) : null}
			{nextRunAtMs ? (
				<span className="inline-flex items-center gap-2">
					<span className="text-ink-muted">{t("crons:heartbeat.nextLabel")}</span>
					<Moment at={nextRunAtMs} />
				</span>
			) : null}
		</div>
	);
}

/** Two texts can hold the instructions; with neither, the notice of the page says that nothing runs. */
function PromptSource({ source }: { source: string }): VNode | null {
	if (source === "default") return null;
	return (
		<p className="m-0 an-type-small text-ink-muted">
			{t("crons:heartbeat.promptSourceLabel")}{" "}
			<span className="text-ink">
				{source === "config" ? t("crons:heartbeat.promptSourceConfig") : t("crons:heartbeat.promptSourceMd")}
			</span>
		</p>
	);
}

function HeartbeatSettings(): VNode {
	const config = heartbeatConfig.value;
	const [draft, setDraft] = useState(() => draftOf(config));
	const [switching, setSwitching] = useState(false);
	const [running, setRunning] = useState(false);
	const [problem, setProblem] = useState<HeartbeatProblem | null>(null);
	const { saving, saved, error, setSaving, flashSaved, setError } = useSaveState();
	const form = useRef<HTMLFormElement>(null);
	const enabled = config.enabled !== false;
	const job = findHeartbeatJob();
	const blockedReason = runBlockedReason(config, job);
	// Only `cron.list` says that the account was deleted: it then counts as Automatic, so saving clears it.
	const deletedAccount = cronJobs.value.find((other) => other.name === "__heartbeat__")?.accountRemovedLabel || "";
	const account = deletedAccount && draft.account === (config.account || "") ? "" : draft.account;

	function change(patch: Partial<HeartbeatDraft>): void {
		setDraft((current) => ({ ...current, ...patch }));
		setProblem(null);
		setError(null);
	}

	function errorOf(field: HeartbeatField): string | undefined {
		return problem?.field === field ? problem.text : undefined;
	}

	/** Gives back why it was refused, or null. */
	async function update(next: HeartbeatConfig): Promise<string | null> {
		const res = await sendRpc("heartbeat.update", next);
		if (!res?.ok) return t("crons:heartbeat.saveFailed", { error: refusalReason(res?.error) });
		heartbeatConfig.value = next;
		refreshGon();
		loadHeartbeatStatus();
		refreshJobs();
		return null;
	}

	async function onSave(event: Event): Promise<void> {
		event.preventDefault();
		const found = problemOf(draft, config);
		setProblem(found);
		setError(null);
		if (found) {
			form.current?.querySelector<HTMLElement>(`[data-field="${found.field}"]`)?.focus();
			return;
		}
		const next = configOf(draft, enabled, account);
		setSaving(true);
		const refused = await update(next);
		setSaving(false);
		if (refused) {
			setError(refused);
			return;
		}
		// What was typed while it was saving stays.
		setDraft((current) => (current === draft ? draftOf(next) : current));
		flashSaved();
	}

	async function onSwitch(on: boolean): Promise<void> {
		setSwitching(true);
		const refused = await update({ ...config, enabled: on });
		setSwitching(false);
		if (refused) showToast(refused, "error");
	}

	async function onRunNow(): Promise<void> {
		setRunning(true);
		const res = await sendRpc("heartbeat.run", {}, RUN_TIMEOUT_MS);
		setRunning(false);
		if (!res?.ok) showToast(t("crons:heartbeat.runFailed", { error: refusalReason(res?.error) }), "error");
		loadHeartbeatStatus();
		loadHeartbeatRuns();
		refreshJobs();
	}

	return (
		<Page width="narrow">
			<PageHeader
				title={t("crons:sidebar.heartbeat")}
				subtitle={t("crons:heartbeat.description")}
				actions={
					<>
						<Switch
							label={t("crons:heartbeat.active")}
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
			<HeartbeatJobStatus job={job} />

			<form ref={form} noValidate className="flex flex-col gap-6" onSubmit={(event) => void onSave(event)}>
				<Section title={t("crons:heartbeat.scheduleTitle")}>
					<TextField
						data-field="every"
						label={t("crons:heartbeat.intervalLabel")}
						hint={t("crons:heartbeat.intervalHint")}
						error={errorOf("every")}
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
					<PromptSource source={promptSourceOf(heartbeatStatus.value)} />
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
					{draft.deliver ? (
						<div className="grid items-start gap-4 sm:grid-cols-2">
							<TextField
								data-field="channel"
								label={t("crons:jobs.channelAccount")}
								hint={t("crons:heartbeat.channelHint")}
								error={errorOf("channel")}
								required
								placeholder="my-bot"
								suggestions={channelAccounts.value.map((channel) => ({
									value: channel.account_id,
									label: channel.name || channel.account_id,
								}))}
								value={draft.channel}
								onInput={(channel) => change({ channel })}
							/>
							<TextField
								data-field="chatId"
								label={t("crons:jobs.chatId")}
								hint={t("crons:jobs.chatIdHint")}
								error={errorOf("chatId")}
								required
								placeholder="123456789"
								value={draft.chatId}
								onInput={(chatId) => change({ chatId })}
							/>
						</div>
					) : null}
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
					{draft.sandboxed ? (
						<SandboxImageField value={draft.sandboxImage} onChange={(sandboxImage) => change({ sandboxImage })} />
					) : null}
				</Section>

				<Actions align="end">
					<FormMessage error={error} />
					<SaveButton type="submit" saving={saving} saved={saved} label={t("crons:heartbeat.save")} />
				</Actions>
			</form>

			<Section title={t("crons:heartbeat.recentRunsTitle")}>
				<RunList label={t("crons:heartbeat.recentRunsTitle")} {...heartbeatRuns.value} onRetry={loadHeartbeatRuns} />
			</Section>
		</Page>
	);
}

export function HeartbeatPanel(): VNode {
	useEffect(() => {
		loadHeartbeatStatus();
		loadSandboxImages();
		loadChannelAccounts();
		loadHeartbeatRuns();
	}, []);
	useFreshJobs();
	return <HeartbeatSettings />;
}
