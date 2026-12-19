// Creates or edits a scheduled job.

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { ComboboxField } from "../../components/ui/Combobox";
import { Dialog } from "../../components/ui/Dialog";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { SaveButton } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import { models as modelsSig } from "../../stores/model-store";
import { type CronJob, channelAccounts, refreshJobs } from "./cron-store";
import {
	browserTimezone,
	type DraftField,
	type DraftProblem,
	draftOf,
	type JobDraft,
	NEW_JOB,
	namedSessionOf,
	problemOf,
	settingsOf,
} from "./job-draft";
import { SandboxImageField } from "./SandboxImageField";

function timezoneHint(): string {
	const tz = browserTimezone();
	return tz ? t("crons:status.tzHelp", { tz }) : t("crons:status.tzHelpGeneric");
}

interface DraftFieldsProps {
	draft: JobDraft;
	errorOf: (field: DraftField) => string | undefined;
	onChange: (patch: Partial<JobDraft>) => void;
}

function ScheduleFields({ draft, errorOf, onChange }: DraftFieldsProps): VNode {
	if (draft.scheduleKind === "at") {
		return (
			<TextField
				data-field="at"
				type="datetime-local"
				label={t("crons:modal.atLabel")}
				hint={t("crons:modal.atHint", { tz: browserTimezone() })}
				error={errorOf("at")}
				required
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
				error={errorOf("every")}
				required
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
				hint={<RichText text={t("crons:modal.cronHint")} />}
				error={errorOf("cron")}
				placeholder="*/5 * * * *"
				mono
				required
				value={draft.cron}
				onInput={(cron) => onChange({ cron })}
			/>
			<TextField
				data-field="tz"
				label={t("crons:heartbeat.timezoneLabel")}
				hint={timezoneHint()}
				error={errorOf("tz")}
				placeholder="Europe/Paris"
				value={draft.timezone}
				onInput={(timezone) => onChange({ timezone })}
			/>
		</>
	);
}

/** Where the answer of an agent turn goes. */
function DeliveryFields({ draft, errorOf, onChange }: DraftFieldsProps): VNode {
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
						data-field="channel"
						label={t("crons:jobs.channelAccount")}
						error={errorOf("channel")}
						required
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
						data-field="chatId"
						label={t("crons:jobs.chatId")}
						hint={t("crons:jobs.chatIdHint")}
						error={errorOf("chatId")}
						required
						placeholder="123456789"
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
	const [problem, setProblem] = useState<DraftProblem | null>(null);
	const [refusal, setRefusal] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const fields = useRef<HTMLDivElement>(null);
	const namedSession = namedSessionOf(job);
	const agentSession = namedSession ? "named" : "isolated";

	function change(patch: Partial<JobDraft>): void {
		setDraft((current) => ({ ...current, ...patch }));
		setProblem(null);
		setRefusal(null);
	}

	function errorOf(field: DraftField): string | undefined {
		return problem?.field === field ? problem.text : undefined;
	}

	async function save(): Promise<void> {
		const found = problemOf(draft, job);
		setProblem(found);
		setRefusal(null);
		if (found) {
			fields.current?.querySelector<HTMLElement>(`[data-field="${found.field}"]`)?.focus();
			return;
		}
		const patch = settingsOf(draft, job);
		setSaving(true);
		const res = await sendRpc(job ? "cron.update" : "cron.add", job ? { id: job.id, patch } : patch);
		setSaving(false);
		if (!res?.ok) {
			setRefusal(t("crons:modal.saveFailed", { error: refusalReason(res?.error) }));
			return;
		}
		onClose();
		refreshJobs();
	}

	const isTurn = draft.payloadKind === "agentTurn";
	return (
		<Dialog
			open
			onClose={onClose}
			title={job ? t("crons:modal.editJobTitle") : t("crons:modal.addJobTitle")}
			onSubmit={() => void save()}
			footer={
				<>
					<FormMessage error={refusal} />
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<SaveButton
						type="submit"
						saving={saving}
						label={job ? t("crons:modal.saveJob") : t("crons:modal.addThisJob")}
					/>
				</>
			}
		>
			<div ref={fields} className="flex flex-col gap-4">
				<TextField
					data-field="name"
					label={t("crons:jobs.headerName")}
					error={errorOf("name")}
					required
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
				<ScheduleFields draft={draft} errorOf={errorOf} onChange={change} />
				<SelectField
					data-field="payloadKind"
					label={t("crons:modal.payloadTypeLabel")}
					hint={isTurn ? t("crons:jobs.agentTurnHint") : t("crons:jobs.systemEventHint")}
					value={draft.payloadKind}
					onChange={(payloadKind) =>
						change({ payloadKind, sessionTarget: payloadKind === "systemEvent" ? "main" : agentSession })
					}
					options={[
						{ value: "systemEvent", label: t("crons:modal.systemEventOption") },
						{ value: "agentTurn", label: t("crons:modal.agentTurnOption") },
					]}
				/>
				<TextAreaField
					data-field="message"
					label={t("crons:modal.messageLabel")}
					error={errorOf("message")}
					required
					placeholder={isTurn ? t("crons:jobs.promptPlaceholder") : t("crons:jobs.messagePlaceholder")}
					value={draft.message}
					onInput={(message) => change({ message })}
				/>
				{isTurn ? (
					<>
						<ModelAccountSelect
							label={t("crons:heartbeat.modelLabel")}
							models={modelsSig.value}
							model={draft.model}
							account={draft.account}
							deletedAccount={job?.accountRemovedLabel}
							onChange={(model, account) => change({ model, account })}
							accountFieldId="cronAccount"
						/>
						<DeliveryFields draft={draft} errorOf={errorOf} onChange={change} />
					</>
				) : null}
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
						...(namedSession
							? [{ value: "named" as const, label: t("crons:modal.targetNamed", { name: namedSession.named }) }]
							: []),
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
				{draft.executionTarget === "sandbox" ? (
					<SandboxImageField value={draft.sandboxImage} onChange={(sandboxImage) => change({ sandboxImage })} />
				) : null}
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
