// Creates or edits a scheduled job.

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { ComboboxField } from "../../components/ui/Combobox";
import { Dialog } from "../../components/ui/Dialog";
import { TextField } from "../../components/ui/Input";
import { SaveButton } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { models as modelsSig } from "../../stores/model-store";
import { type CronJob, type CronSchedule, channelAccounts, loadJobs, loadStatus } from "./cron-store";
import { SandboxImageField } from "./SandboxImageField";

type ScheduleKind = "at" | "every" | "cron";
type PayloadKind = "systemEvent" | "agentTurn";
type SessionTarget = "isolated" | "main";
type ExecutionTarget = "sandbox" | "host";

interface JobDraft {
	name: string;
	scheduleKind: ScheduleKind;
	at: string;
	everySeconds: string;
	cron: string;
	timezone: string;
	payloadKind: PayloadKind;
	message: string;
	model: string;
	account: string;
	deliver: boolean;
	channel: string;
	chatId: string;
	sessionTarget: SessionTarget;
	executionTarget: ExecutionTarget;
	sandboxImage: string;
	deleteAfterRun: boolean;
	enabled: boolean;
}

/** The fields a job cannot do without. */
type NeededField = "name" | "at" | "every" | "cron" | "message";

const NEW_JOB: JobDraft = {
	name: "",
	scheduleKind: "cron",
	at: "",
	everySeconds: "",
	cron: "",
	timezone: "",
	payloadKind: "systemEvent",
	message: "",
	model: "",
	account: "",
	deliver: false,
	channel: "",
	chatId: "",
	sessionTarget: "main",
	executionTarget: "sandbox",
	sandboxImage: "",
	deleteAfterRun: false,
	enabled: true,
};

function scheduleDraftOf(schedule: CronSchedule): Partial<JobDraft> {
	if (schedule.kind === "at") {
		return { scheduleKind: "at", at: new Date(schedule.at_ms ?? 0).toISOString().slice(0, 16) };
	}
	if (schedule.kind === "every") {
		return { scheduleKind: "every", everySeconds: String(Math.round((schedule.every_ms ?? 0) / 1000)) };
	}
	return { scheduleKind: "cron", cron: schedule.expr || "", timezone: schedule.tz || "" };
}

function draftOf(job: CronJob): JobDraft {
	const { schedule, payload } = job;
	const isTurn = payload.kind === "agentTurn";
	return {
		...NEW_JOB,
		...scheduleDraftOf(schedule),
		name: job.name,
		payloadKind: payload.kind as PayloadKind,
		message: payload.text || payload.message || "",
		model: isTurn ? payload.model || "" : "",
		// A deleted account counts as Automatic, so saving clears it.
		account: isTurn && !job.accountRemovedLabel ? payload.accountId || "" : "",
		deliver: payload.deliver === true,
		channel: payload.channel || "",
		chatId: payload.to || "",
		sessionTarget: (job.sessionTarget as SessionTarget | undefined) || "main",
		executionTarget: job.sandbox?.enabled === false ? "host" : "sandbox",
		sandboxImage: job.sandbox?.image || "",
		deleteAfterRun: !!job.deleteAfterRun,
		enabled: job.enabled,
	};
}

/** Null when the field of the chosen kind is empty or makes no sense. */
function scheduleOf(draft: JobDraft): CronSchedule | null {
	if (draft.scheduleKind === "at") {
		const at = new Date(draft.at).getTime();
		return Number.isNaN(at) ? null : { kind: "at", at_ms: at };
	}
	if (draft.scheduleKind === "every") {
		const seconds = parseInt(draft.everySeconds, 10);
		return seconds > 0 ? { kind: "every", every_ms: seconds * 1000 } : null;
	}
	const expr = draft.cron.trim();
	if (!expr) return null;
	const tz = draft.timezone.trim();
	return { kind: "cron", expr, ...(tz ? { tz } : {}) };
}

function payloadOf(draft: JobDraft): Record<string, unknown> {
	const text = draft.message.trim();
	if (draft.payloadKind === "systemEvent") return { kind: "systemEvent", text };
	const chatId = draft.chatId.trim();
	return {
		kind: "agentTurn",
		message: text,
		deliver: draft.deliver,
		...(draft.deliver && draft.channel ? { channel: draft.channel } : {}),
		...(draft.deliver && chatId ? { to: chatId } : {}),
		...(draft.model ? { model: draft.model, accountId: draft.account || null } : {}),
	};
}

function missingField(draft: JobDraft): NeededField | null {
	if (!draft.name.trim()) return "name";
	if (!scheduleOf(draft)) return draft.scheduleKind;
	return draft.message.trim() ? null : "message";
}

function settingsOf(draft: JobDraft): Record<string, unknown> {
	const sandboxed = draft.executionTarget === "sandbox";
	return {
		name: draft.name.trim(),
		schedule: scheduleOf(draft),
		payload: payloadOf(draft),
		sessionTarget: draft.sessionTarget,
		deleteAfterRun: draft.deleteAfterRun,
		enabled: draft.enabled,
		sandbox: { enabled: sandboxed, image: sandboxed ? draft.sandboxImage || null : null },
	};
}

function timezoneHint(): string {
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return tz ? t("crons:status.tzHelp", { tz }) : t("crons:status.tzHelpGeneric");
}

interface DraftFieldsProps {
	draft: JobDraft;
	onChange: (patch: Partial<JobDraft>) => void;
}

interface ScheduleFieldsProps extends DraftFieldsProps {
	missing: NeededField | null;
}

function ScheduleFields({ draft, missing, onChange }: ScheduleFieldsProps): VNode {
	if (draft.scheduleKind === "at") {
		return (
			<TextField
				data-field="at"
				type="datetime-local"
				label={t("crons:modal.atLabel")}
				error={missing === "at" ? t("crons:modal.atRequired") : undefined}
				value={draft.at}
				onInput={(at) => onChange({ at })}
			/>
		);
	}
	if (draft.scheduleKind === "every") {
		return (
			<TextField
				data-field="every"
				type="number"
				min="1"
				label={t("crons:modal.everyLabel")}
				error={missing === "every" ? t("crons:modal.everyRequired") : undefined}
				value={draft.everySeconds}
				onInput={(everySeconds) => onChange({ everySeconds })}
			/>
		);
	}
	return (
		<>
			<TextField
				data-field="cron"
				label={t("crons:modal.cronLabel")}
				error={missing === "cron" ? t("crons:modal.cronRequired") : undefined}
				placeholder="*/5 * * * *"
				mono
				value={draft.cron}
				onInput={(cron) => onChange({ cron })}
			/>
			<TextField
				data-field="tz"
				label={t("crons:heartbeat.timezoneLabel")}
				hint={timezoneHint()}
				placeholder="Europe/Paris"
				value={draft.timezone}
				onInput={(timezone) => onChange({ timezone })}
			/>
		</>
	);
}

/** Where the answer of an agent turn goes. */
function DeliveryFields({ draft, onChange }: DraftFieldsProps): VNode {
	return (
		<>
			<Checkbox
				label={t("crons:jobs.deliverOutput")}
				checked={draft.deliver}
				onChange={(deliver) => onChange({ deliver })}
			/>
			{draft.deliver ? (
				<>
					<ComboboxField
						label={t("crons:jobs.channelAccount")}
						options={channelAccounts.value.map((channel) => ({
							value: channel.account_id,
							label: channel.name || channel.account_id,
						}))}
						value={draft.channel}
						onChange={(channel: string) => onChange({ channel })}
						emptyLabel={t("crons:jobs.selectAccount")}
						search={t("crons:search.channels")}
					/>
					<TextField
						label={t("crons:jobs.chatIdRecipient")}
						placeholder="Telegram chat_id"
						value={draft.chatId}
						onInput={(chatId) => onChange({ chatId })}
					/>
				</>
			) : null}
		</>
	);
}

interface CronJobDialogProps {
	/** Null for a new one. */
	job: CronJob | null;
	onClose: () => void;
}

export function CronJobDialog({ job, onClose }: CronJobDialogProps): VNode {
	const [draft, setDraft] = useState<JobDraft>(() => (job ? draftOf(job) : NEW_JOB));
	const [missing, setMissing] = useState<NeededField | null>(null);
	const [saving, setSaving] = useState(false);
	const fields = useRef<HTMLDivElement>(null);

	function change(patch: Partial<JobDraft>): void {
		setDraft((current) => ({ ...current, ...patch }));
		setMissing(null);
	}

	function ask(field: NeededField): void {
		setMissing(field);
		fields.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus();
	}

	function save(): void {
		const needed = missingField(draft);
		if (needed) {
			ask(needed);
			return;
		}
		const patch = settingsOf(draft);
		setSaving(true);
		sendRpc(job ? "cron.update" : "cron.add", job ? { id: job.id, patch } : patch).then((res) => {
			setSaving(false);
			if (!res?.ok) return;
			onClose();
			loadJobs();
			loadStatus();
		});
	}

	const isTurn = draft.payloadKind === "agentTurn";
	return (
		<Dialog
			open
			onClose={onClose}
			title={job ? t("crons:modal.editJobTitle") : t("crons:modal.addJobTitle")}
			onSubmit={save}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<SaveButton
						type="submit"
						saving={saving}
						label={job ? t("common:actions.update") : t("crons:modal.create")}
					/>
				</>
			}
		>
			<div ref={fields} className="flex flex-col gap-4">
				<TextField
					data-field="name"
					label={t("crons:jobs.headerName")}
					error={missing === "name" ? t("crons:modal.nameRequired") : undefined}
					placeholder={t("crons:modal.namePlaceholder")}
					value={draft.name}
					onInput={(name) => change({ name })}
				/>
				<SelectField
					data-field="schedKind"
					label={t("crons:modal.scheduleTypeLabel")}
					value={draft.scheduleKind}
					onChange={(scheduleKind) => change({ scheduleKind })}
					options={[
						{ value: "at", label: t("crons:jobs.runOnce") },
						{ value: "every", label: t("crons:modal.scheduleEveryOption") },
						{ value: "cron", label: t("crons:modal.scheduleCronOption") },
					]}
				/>
				<ScheduleFields draft={draft} missing={missing} onChange={change} />
				<SelectField
					data-field="payloadKind"
					label={t("crons:modal.payloadTypeLabel")}
					hint={isTurn ? t("crons:jobs.agentTurnHint") : t("crons:jobs.systemEventHint")}
					value={draft.payloadKind}
					onChange={(payloadKind) =>
						change({ payloadKind, sessionTarget: payloadKind === "systemEvent" ? "main" : "isolated" })
					}
					options={[
						{ value: "systemEvent", label: t("crons:modal.systemEventOption") },
						{ value: "agentTurn", label: t("crons:modal.agentTurnOption") },
					]}
				/>
				<TextAreaField
					data-field="message"
					label={t("crons:modal.messageLabel")}
					error={missing === "message" ? t("crons:modal.messageRequired") : undefined}
					placeholder={isTurn ? t("crons:jobs.promptPlaceholder") : t("crons:jobs.messagePlaceholder")}
					value={draft.message}
					onInput={(message) => change({ message })}
				/>
				<ModelAccountSelect
					label={t("crons:jobs.modelAgentTurn")}
					hint={t("crons:jobs.modelAgentTurnHint")}
					models={modelsSig.value}
					model={draft.model}
					account={draft.account}
					deletedAccount={job?.accountRemovedLabel}
					onChange={(model, account) => change({ model, account })}
					accountFieldId="cronAccount"
				/>
				{isTurn ? <DeliveryFields draft={draft} onChange={change} /> : null}
				<SelectField
					data-field="target"
					label={t("crons:modal.sessionTargetLabel")}
					value={draft.sessionTarget}
					onChange={(sessionTarget) =>
						change({ sessionTarget, payloadKind: sessionTarget === "main" ? "systemEvent" : "agentTurn" })
					}
					options={[
						{ value: "isolated", label: t("crons:modal.targetIsolated") },
						{ value: "main", label: t("crons:modal.targetMain") },
					]}
				/>
				<SelectField
					data-field="executionTarget"
					label={t("crons:jobs.executionTarget")}
					value={draft.executionTarget}
					onChange={(executionTarget) => change({ executionTarget })}
					options={[
						{ value: "sandbox", label: t("crons:heartbeat.sandboxTitle") },
						{ value: "host", label: t("crons:jobs.host") },
					]}
				/>
				<SandboxImageField
					value={draft.sandboxImage}
					onChange={(sandboxImage) => change({ sandboxImage })}
					hint={t("crons:jobs.sandboxOnly")}
				/>
				<Checkbox
					data-field="deleteAfter"
					label={t("crons:modal.deleteAfterRun")}
					checked={draft.deleteAfterRun}
					onChange={(deleteAfterRun) => change({ deleteAfterRun })}
				/>
				<Checkbox
					data-field="enabled"
					label={t("crons:jobs.headerEnabled")}
					checked={draft.enabled}
					onChange={(enabled) => change({ enabled })}
				/>
			</div>
		</Dialog>
	);
}
