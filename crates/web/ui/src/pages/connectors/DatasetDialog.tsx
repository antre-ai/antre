// The form that says what to keep from a connection: in words for a calendar, field by field for the others.

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { Dialog } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
import { Field, Fieldset } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { Notice } from "../../components/ui/Notice";
import { TextAreaField } from "../../components/ui/Textarea";
import { useTranslation } from "../../i18n";
import type {
	CalDavConnectorDataset,
	ConnectorAccount,
	ConnectorDataset,
	ConnectorDatasetCompileResponse,
	ConnectorDatasetDraft,
	JsonValue,
} from "../../types/connector";
import { showToast } from "../../ui";
import { FormFooter } from "./FormFooter";
import { connectorRpc } from "./rpc";

interface DatasetDialogProps {
	accounts: ConnectorAccount[];
	dataset: ConnectorDataset | null;
	onClose: () => void;
	onSaved: () => Promise<void>;
}

function currentDraft(dataset: CalDavConnectorDataset): ConnectorDatasetDraft {
	return {
		name: dataset.name,
		config: dataset.config,
		...(dataset.scheduleMinutes === undefined ? {} : { scheduleMinutes: dataset.scheduleMinutes }),
		projections: dataset.projections,
		enabled: dataset.enabled,
	};
}

function accountDetail(account: ConnectorAccount): string {
	if (account.kind === "caldav") return account.username;
	if (account.kind === "channel_history") return `${account.channelType} · ${account.channelAccountId}`;
	if (account.kind === "gmail") return "Google Workspace";
	return `${account.himalayaBackend} · ${account.himalayaAccountName}`;
}

function parseOverrides(value: string): JsonValue | undefined {
	if (!value.trim()) return undefined;
	const parsed: unknown = JSON.parse(value);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("overrides-must-be-object");
	}
	return parsed as JsonValue;
}

interface DraftPreviewProps {
	preview: ConnectorDatasetCompileResponse;
	compiled: boolean;
}

function DraftPreview({ preview, compiled }: DraftPreviewProps): VNode {
	const { t } = useTranslation("connectors");
	const { draft } = preview;
	const selection = draft.config.selection;
	const filters = draft.config.filters;
	const calendars =
		selection.mode === "all" ? t("datasets.all") : selection.calendarHrefs.join(", ") || t("datasets.none");
	const dates = filters.startDate
		? filters.endDate
			? t("datasets.dateRange", { start: filters.startDate, end: filters.endDate })
			: t("datasets.startingDate", { date: filters.startDate })
		: filters.endDate
			? t("datasets.endingDate", { date: filters.endDate })
			: t("datasets.anyDate");
	const projections = [
		draft.projections.jsonl ? t("datasets.jsonl") : null,
		draft.projections.markdown ? t("datasets.markdown") : null,
	].filter((projection): projection is string => projection !== null);

	return (
		<Card
			aria-label={t("datasets.previewDraft")}
			title={t("datasets.previewDraft")}
			actions={compiled ? <Badge tone="ok">{t("datasets.readyToSave")}</Badge> : null}
		>
			<p>{preview.summary}</p>
			<KeyValue
				items={[
					{ label: t("datasets.previewName"), value: draft.name },
					{ label: t("datasets.previewCalendars"), value: calendars },
					{ label: t("datasets.previewDates"), value: dates },
					{
						label: t("datasets.previewAccepted"),
						value: filters.acceptedByAccount ? t("datasets.acceptedOnly") : t("datasets.anyAcceptance"),
					},
					{
						label: t("datasets.previewSchedule"),
						value: draft.scheduleMinutes
							? t("datasets.everyMinutes", { count: draft.scheduleMinutes })
							: t("datasets.manual"),
					},
					{ label: t("datasets.previewProjections"), value: projections.join(", ") || t("datasets.none") },
					{ label: t("datasets.previewEnabled"), value: draft.enabled ? t("status.enabled") : t("status.disabled") },
				]}
			/>
			<div role="status" className="empty:hidden">
				{preview.warnings.length > 0 ? (
					<Notice tone="warn" title={t("datasets.previewWarnings")}>
						<ul className="list-disc pl-4">
							{preview.warnings.map((warning) => (
								<li key={warning}>{warning}</li>
							))}
						</ul>
					</Notice>
				) : null}
			</div>
			{compiled ? null : <Notice tone="warn">{t("datasets.compileRequired")}</Notice>}
		</Card>
	);
}

const TITLES = {
	calendar: { add: "datasets.addTitle", edit: "datasets.editTitle" },
	channel: { add: "datasets.addChannelTitle", edit: "datasets.editChannelTitle" },
	email: { add: "datasets.addEmailTitle", edit: "datasets.editEmailTitle" },
};

export function DatasetDialog({ accounts, dataset, onClose, onSaved }: DatasetDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [accountId, setAccountId] = useState(dataset?.accountId ?? accounts[0]?.id ?? "");
	const [instruction, setInstruction] = useState(dataset?.instruction ?? "");
	const [channelId, setChannelId] = useState(dataset?.kind === "channel_history" ? dataset.config.channelId : "");
	const [threadId, setThreadId] = useState(dataset?.kind === "channel_history" ? dataset.config.threadId : "");
	const [limit, setLimit] = useState(dataset?.kind === "channel_history" ? String(dataset.config.limit) : "100");
	const [emailQuery, setEmailQuery] = useState(
		dataset?.kind === "gmail" ? dataset.config.query : dataset?.kind === "himalaya" ? (dataset.config.query ?? "") : "",
	);
	const [mailboxes, setMailboxes] = useState(
		dataset?.kind === "himalaya" ? dataset.config.mailboxIds.join("\n") : "INBOX",
	);
	const [maxMessages, setMaxMessages] = useState(
		dataset?.kind === "gmail" || dataset?.kind === "himalaya" ? String(dataset.config.maxMessages) : "500",
	);
	const [includeBodies, setIncludeBodies] = useState(
		dataset?.kind === "gmail"
			? dataset.config.includeBody
			: dataset?.kind === "himalaya"
				? dataset.config.includeBodies
				: true,
	);
	const [name, setName] = useState(dataset?.name ?? "");
	const [schedule, setSchedule] = useState(
		dataset?.scheduleMinutes === null || dataset?.scheduleMinutes === undefined ? "" : String(dataset.scheduleMinutes),
	);
	const [jsonl, setJsonl] = useState(dataset?.projections.jsonl ?? true);
	const [markdown, setMarkdown] = useState(dataset?.projections.markdown ?? true);
	const [enabled, setEnabled] = useState(dataset?.enabled ?? true);
	const [advancedJson, setAdvancedJson] = useState("");
	const [preview, setPreview] = useState<ConnectorDatasetCompileResponse | null>(() =>
		dataset?.kind === "caldav"
			? {
					draft: currentDraft(dataset),
					summary: t("datasets.currentDraftSummary"),
					warnings: [],
				}
			: null,
	);
	const [compiled, setCompiled] = useState(false);
	const [compiling, setCompiling] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const revision = useRef(0);
	const selectedAccount = accounts.find((account) => account.id === accountId);
	const channelHistory = dataset?.kind === "channel_history" || selectedAccount?.kind === "channel_history";
	const emailDataset =
		dataset?.kind === "gmail" ||
		dataset?.kind === "himalaya" ||
		selectedAccount?.kind === "gmail" ||
		selectedAccount?.kind === "himalaya";

	function invalidate(): void {
		revision.current += 1;
		setCompiled(false);
		setCompiling(false);
		setError(null);
	}

	async function compile(): Promise<void> {
		if (!(accountId && instruction.trim())) {
			setError(t("datasets.instructionRequired"));
			return;
		}
		let overrides: JsonValue | undefined;
		try {
			overrides = parseOverrides(advancedJson);
		} catch {
			setError(t("datasets.overridesInvalid"));
			return;
		}

		const compileRevision = revision.current + 1;
		revision.current = compileRevision;
		setCompiling(true);
		setCompiled(false);
		setError(null);
		try {
			const result = await connectorRpc("connectors.datasets.compile", {
				accountId,
				...(dataset ? { datasetId: dataset.id } : {}),
				instruction: instruction.trim(),
				...(overrides === undefined ? {} : { overrides }),
			});
			if (revision.current !== compileRevision) return;
			setPreview(result);
			setCompiled(true);
		} catch (caught: unknown) {
			if (revision.current === compileRevision) {
				setError(caught instanceof Error ? caught.message : String(caught));
			}
		} finally {
			if (revision.current === compileRevision) setCompiling(false);
		}
	}

	async function submit(): Promise<void> {
		if (channelHistory) {
			if (!(name.trim() && channelId.trim() && threadId.trim())) {
				setError(t("datasets.channelRequired"));
				return;
			}
			const parsedLimit = Number(limit);
			if (!(Number.isSafeInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 200)) {
				setError(t("datasets.limitInvalid"));
				return;
			}
			const scheduleMinutes = schedule.trim() ? Number(schedule) : null;
			if (scheduleMinutes !== null && !(Number.isSafeInteger(scheduleMinutes) && scheduleMinutes > 0)) {
				setError(t("datasets.scheduleInvalid"));
				return;
			}
			setSaving(true);
			setError(null);
			let saved = false;
			try {
				const values = {
					instruction: `Keep up to ${parsedLimit} messages from channel ${channelId.trim()} in thread ${threadId.trim()}.`,
					name: name.trim(),
					config: {
						schemaVersion: dataset?.kind === "channel_history" ? dataset.config.schemaVersion : 1,
						channelId: channelId.trim(),
						threadId: threadId.trim(),
						limit: parsedLimit,
					},
					scheduleMinutes,
					projections: { jsonl, markdown },
					enabled,
				};
				if (dataset) await connectorRpc("connectors.datasets.update", { id: dataset.id, ...values });
				else await connectorRpc("connectors.datasets.add", { accountId, ...values });
				saved = true;
				await onSaved();
				showToast(t("datasets.saved"), "success");
				onClose();
			} catch (caught: unknown) {
				if (saved) {
					showToast(t("refreshFailed"), "error");
					onClose();
				} else {
					setError(caught instanceof Error ? caught.message : String(caught));
				}
			} finally {
				setSaving(false);
			}
			return;
		}
		if (emailDataset) {
			if (
				!(name.trim() && selectedAccount && (selectedAccount.kind === "gmail" || selectedAccount.kind === "himalaya"))
			) {
				setError(t("datasets.emailRequired"));
				return;
			}
			const parsedMax = Number(maxMessages);
			if (!(Number.isSafeInteger(parsedMax) && parsedMax >= 1 && parsedMax <= 1000)) {
				setError(t("datasets.emailLimitInvalid"));
				return;
			}
			const scheduleMinutes = schedule.trim() ? Number(schedule) : null;
			if (scheduleMinutes !== null && !(Number.isSafeInteger(scheduleMinutes) && scheduleMinutes > 0)) {
				setError(t("datasets.scheduleInvalid"));
				return;
			}
			const mailboxIds = mailboxes
				.split(/\r?\n/)
				.map((value) => value.trim())
				.filter(Boolean);
			if (selectedAccount.kind === "himalaya" && (mailboxIds.length === 0 || mailboxIds.length > 32)) {
				setError(t("datasets.mailboxesInvalid"));
				return;
			}
			const supportsQuery =
				selectedAccount.kind !== "himalaya" ||
				(selectedAccount.himalayaBackend !== "gmail" && selectedAccount.himalayaBackend !== "msgraph");
			const config =
				selectedAccount.kind === "gmail"
					? { schemaVersion: 1, query: emailQuery.trim(), maxMessages: parsedMax, includeBody: includeBodies }
					: {
							schemaVersion: 1,
							mailboxIds,
							...(supportsQuery && emailQuery.trim() ? { query: emailQuery.trim() } : {}),
							maxMessages: parsedMax,
							includeBodies,
						};
			setSaving(true);
			setError(null);
			try {
				const values = {
					instruction:
						selectedAccount.kind === "gmail"
							? `Keep up to ${parsedMax} Gmail messages matching ${emailQuery.trim() || "all mail"}.`
							: `Keep up to ${parsedMax} messages from ${mailboxIds.join(", ")}.`,
					name: name.trim(),
					config,
					scheduleMinutes,
					projections: { jsonl, markdown },
					enabled,
				};
				if (dataset) await connectorRpc("connectors.datasets.update", { id: dataset.id, ...values });
				else await connectorRpc("connectors.datasets.add", { accountId, ...values });
				await onSaved();
				showToast(t("datasets.saved"), "success");
				onClose();
			} catch (caught: unknown) {
				setError(caught instanceof Error ? caught.message : String(caught));
			} finally {
				setSaving(false);
			}
			return;
		}
		if (!(compiled && preview)) return;
		const values = { instruction: instruction.trim(), ...preview.draft };
		setSaving(true);
		setError(null);
		let saved = false;
		try {
			if (dataset) {
				await connectorRpc("connectors.datasets.update", { id: dataset.id, ...values });
			} else {
				await connectorRpc("connectors.datasets.add", { accountId, ...values });
			}
			saved = true;
			await onSaved();
			showToast(t("datasets.saved"), "success");
			onClose();
		} catch (caught: unknown) {
			if (saved) {
				showToast(t("refreshFailed"), "error");
				onClose();
			} else {
				setError(caught instanceof Error ? caught.message : String(caught));
			}
		} finally {
			setSaving(false);
		}
	}

	const supportsQuery =
		selectedAccount?.kind !== "himalaya" ||
		selectedAccount.himalayaBackend === "imap" ||
		selectedAccount.himalayaBackend === "jmap" ||
		selectedAccount.himalayaBackend === "maildir" ||
		selectedAccount.himalayaBackend === "m2dir";

	const titles = TITLES[channelHistory ? "channel" : emailDataset ? "email" : "calendar"];

	const exportFields = (
		<>
			<Fieldset legend={t("datasets.projections")} layout="row">
				<Checkbox label={t("datasets.jsonl")} checked={jsonl} onChange={setJsonl} />
				<Checkbox label={t("datasets.markdown")} checked={markdown} onChange={setMarkdown} />
			</Fieldset>
			<Checkbox label={t("datasets.enabled")} checked={enabled} onChange={setEnabled} />
		</>
	);

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={t(titles[dataset ? "edit" : "add"])}
			footer={
				<FormFooter
					error={error}
					saving={saving}
					disabled={channelHistory || emailDataset ? !accountId : !(compiled && preview)}
					saveLabel={dataset ? t("datasets.save") : t("datasets.create")}
					onCancel={onClose}
				/>
			}
		>
			<Field label={t("datasets.account")}>
				<ChoiceCards
					value={accountId}
					disabled={Boolean(dataset)}
					onChange={(nextAccountId) => {
						if (nextAccountId === accountId) return;
						setAccountId(nextAccountId);
						invalidate();
					}}
					options={accounts.map((account) => ({
						value: account.id,
						title: account.name,
						meta: accountDetail(account),
					}))}
				/>
			</Field>
			{channelHistory ? (
				<>
					<Notice tone="neutral">{t("datasets.channelHelp")}</Notice>
					<TextField
						id="connector-channel-dataset-name"
						label={t("datasets.name")}
						value={name}
						onInput={setName}
						placeholder={t("datasets.channelNamePlaceholder")}
						required
					/>
					<TextField
						id="connector-channel-id"
						label={t("datasets.channelId")}
						value={channelId}
						onInput={setChannelId}
						placeholder={t("datasets.channelIdPlaceholder")}
						hint={t("datasets.channelIdHelp")}
						mono
						required
					/>
					<TextField
						id="connector-thread-id"
						label={t("datasets.threadId")}
						value={threadId}
						onInput={setThreadId}
						placeholder={t("datasets.threadIdPlaceholder")}
						hint={t("datasets.threadIdHelp")}
						mono
						required
					/>
					<div className="grid gap-4 sm:grid-cols-2">
						<TextField
							id="connector-message-limit"
							label={t("datasets.limit")}
							type="number"
							value={limit}
							onInput={setLimit}
							hint={t("datasets.limitHelp")}
							required
						/>
						<TextField
							id="connector-channel-schedule"
							label={t("datasets.schedule")}
							type="number"
							value={schedule}
							onInput={setSchedule}
							hint={t("datasets.scheduleHelp")}
						/>
					</div>
					{exportFields}
				</>
			) : emailDataset ? (
				<>
					<Notice tone="neutral">{t("datasets.emailHelp")}</Notice>
					<TextField
						id="connector-email-dataset-name"
						label={t("datasets.name")}
						value={name}
						onInput={setName}
						required
					/>
					{selectedAccount?.kind === "himalaya" ? (
						<TextAreaField
							id="connector-email-mailboxes"
							label={t("datasets.mailboxes")}
							value={mailboxes}
							onInput={setMailboxes}
							hint={t("datasets.mailboxesHelp")}
							mono
							required
						/>
					) : null}
					{supportsQuery ? (
						<TextField
							id="connector-email-query"
							label={t("datasets.emailQuery")}
							value={emailQuery}
							onInput={setEmailQuery}
							hint={t("datasets.emailQueryHelp")}
							mono
						/>
					) : null}
					<div className="grid gap-4 sm:grid-cols-2">
						<TextField
							id="connector-email-limit"
							label={t("datasets.emailLimit")}
							type="number"
							value={maxMessages}
							onInput={setMaxMessages}
							required
						/>
						<TextField
							id="connector-email-schedule"
							label={t("datasets.schedule")}
							type="number"
							value={schedule}
							onInput={setSchedule}
							hint={t("datasets.scheduleHelp")}
						/>
					</div>
					<Checkbox label={t("datasets.includeBodies")} checked={includeBodies} onChange={setIncludeBodies} />
					{exportFields}
				</>
			) : (
				<>
					<TextAreaField
						id="connector-dataset-instruction"
						label={t("datasets.instruction")}
						value={instruction}
						onInput={(value) => {
							setInstruction(value);
							invalidate();
						}}
						placeholder={t("datasets.instructionPlaceholder")}
						hint={t("datasets.instructionHelp")}
						rows={5}
						required
					/>
					<Notice tone="neutral" title={t("datasets.examples")}>
						<ul className="list-disc pl-4">
							<li>{t("datasets.exampleAll")}</li>
							<li>{t("datasets.exampleFiltered")}</li>
						</ul>
					</Notice>
					<Disclosure label={t("datasets.advanced")}>
						<TextAreaField
							id="connector-dataset-overrides"
							label={t("datasets.overrides")}
							value={advancedJson}
							onInput={(value) => {
								setAdvancedJson(value);
								invalidate();
							}}
							placeholder={t("datasets.overridesPlaceholder")}
							hint={t("datasets.overridesHelp")}
							rows={5}
							mono
						/>
					</Disclosure>
					<Actions>
						<Button busy={compiling} disabled={!(accountId && instruction.trim())} onClick={() => void compile()}>
							{compiling ? t("datasets.compiling") : t("datasets.compile")}
						</Button>
					</Actions>
					{preview ? <DraftPreview preview={preview} compiled={compiled} /> : null}
				</>
			)}
		</Dialog>
	);
}
