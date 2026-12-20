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
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { TextAreaField } from "../../components/ui/Textarea";
import { formatDate, formatList } from "../../format";
import { useTranslation } from "../../i18n";
import { reasonOf } from "../../refusal";
import type {
	CalDavConnectorDataset,
	ConnectorAccount,
	ConnectorChannelSource,
	ConnectorDataset,
	ConnectorDatasetCompileResponse,
	ConnectorDatasetDraft,
	JsonValue,
} from "../../types/connector";
import { accountSummary } from "./account-summary";
import { FormFooter } from "./FormFooter";
import { type ConnectorRpcParams, changeThenReload, connectorRpc } from "./rpc";

interface DatasetDialogProps {
	accounts: ConnectorAccount[];
	channelSources: ConnectorChannelSource[];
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

function parseOverrides(value: string): JsonValue | undefined {
	if (!value.trim()) return undefined;
	const parsed: unknown = JSON.parse(value);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("overrides-must-be-object");
	}
	return parsed as JsonValue;
}

type DatasetValues = Omit<ConnectorRpcParams["connectors.datasets.update"], "id">;

interface DraftPreviewProps {
	preview: ConnectorDatasetCompileResponse;
	compiled: boolean;
	/** The preview shows a request that was checked, then changed. */
	outdated: boolean;
}

/** "2026-08-01" as a date of the reader's language. It has no time, so no time zone may move it to the day before. */
function formatDay(day: string): string {
	return formatDate(day, { dateStyle: "medium", timeZone: "UTC" }) || day;
}

function DraftPreview({ preview, compiled, outdated }: DraftPreviewProps): VNode {
	const { t } = useTranslation("connectors");
	const { draft } = preview;
	const selection = draft.config.selection;
	const filters = draft.config.filters;
	const calendars =
		selection.mode === "all" ? t("datasets.all") : formatList(selection.calendarHrefs) || t("datasets.none");
	const start = filters.startDate ? formatDay(filters.startDate) : "";
	const end = filters.endDate ? formatDay(filters.endDate) : "";
	const dates =
		start && end
			? t("datasets.dateRange", { start, end })
			: start
				? t("datasets.startingDate", { date: start })
				: end
					? t("datasets.endingDate", { date: end })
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
					{ label: t("datasets.previewProjections"), value: formatList(projections) || t("datasets.none") },
					{ label: t("datasets.previewEnabled"), value: draft.enabled ? t("status.enabled") : t("status.disabled") },
				]}
			/>
			<div role="status" className="empty:absolute">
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
			{compiled ? null : (
				<Notice tone={outdated ? "warn" : "neutral"}>
					{outdated ? t("datasets.compileAgain") : t("datasets.compileRequired")}
				</Notice>
			)}
		</Card>
	);
}

function isWholeNumber(value: number, max: number): boolean {
	return Number.isSafeInteger(value) && value >= 1 && value <= max;
}

const TITLES = {
	calendar: { add: "datasets.addTitle", edit: "datasets.editTitle" },
	channel: { add: "datasets.addChannelTitle", edit: "datasets.editChannelTitle" },
	email: { add: "datasets.addEmailTitle", edit: "datasets.editEmailTitle" },
};

export function DatasetDialog({ accounts, channelSources, dataset, onClose, onSaved }: DatasetDialogProps): VNode {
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
	const [checkedOnce, setCheckedOnce] = useState(false);
	const [compiling, setCompiling] = useState(false);
	const [saving, setSaving] = useState(false);
	const errors = useFormErrors();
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
		errors.clear();
	}

	async function compile(): Promise<void> {
		let overrides: JsonValue | undefined;
		let overridesProblem: string | null = null;
		try {
			overrides = parseOverrides(advancedJson);
		} catch {
			overridesProblem = t("datasets.overridesInvalid");
		}
		const complete = errors.accept({
			account: accountId ? null : t("datasets.accountRequired"),
			instruction: instruction.trim() ? null : t("datasets.instructionRequired"),
			overrides: overridesProblem,
		});
		if (!complete) return;

		const compileRevision = revision.current + 1;
		revision.current = compileRevision;
		setCompiling(true);
		setCompiled(false);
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
			setCheckedOnce(true);
		} catch (caught: unknown) {
			if (revision.current === compileRevision) {
				errors.refuse(reasonOf(caught));
			}
		} finally {
			if (revision.current === compileRevision) setCompiling(false);
		}
	}

	/** Minutes between two syncs, `null` for none. */
	const scheduleMinutes = schedule.trim() ? Number(schedule) : null;
	const scheduleProblem =
		scheduleMinutes === null || isWholeNumber(scheduleMinutes, Number.MAX_SAFE_INTEGER)
			? null
			: t("datasets.scheduleInvalid");
	const nameProblem = name.trim() ? null : t("datasets.nameRequired");

	async function save(values: DatasetValues): Promise<void> {
		setSaving(true);
		errors.clear();
		const refused = await changeThenReload(
			() =>
				dataset
					? connectorRpc("connectors.datasets.update", { id: dataset.id, ...values })
					: connectorRpc("connectors.datasets.add", { accountId, ...values }),
			onSaved,
			t("datasets.saved"),
		);
		setSaving(false);
		if (refused) errors.refuse(refused);
		else onClose();
	}

	/** None when a field is wrong: the form then says which one. */
	function channelValues(): DatasetValues | null {
		const parsedLimit = Number(limit);
		const complete = errors.accept({
			name: nameProblem,
			channel: channelId.trim() ? null : t("datasets.channelIdRequired"),
			thread: threadId.trim() ? null : t("datasets.threadIdRequired"),
			limit: isWholeNumber(parsedLimit, 200) ? null : t("datasets.limitInvalid"),
			schedule: scheduleProblem,
		});
		if (!complete) return null;
		return {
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
	}

	const supportsQuery =
		selectedAccount?.kind !== "himalaya" ||
		(selectedAccount.himalayaBackend !== "gmail" && selectedAccount.himalayaBackend !== "msgraph");

	function emailValues(): DatasetValues | null {
		const source = selectedAccount?.kind === "gmail" || selectedAccount?.kind === "himalaya" ? selectedAccount : null;
		const mailboxIds = mailboxes
			.split(/\r?\n/)
			.map((value) => value.trim())
			.filter(Boolean);
		const mailboxesFit = source?.kind !== "himalaya" || (mailboxIds.length > 0 && mailboxIds.length <= 32);
		const parsedMax = Number(maxMessages);
		const complete = errors.accept({
			account: source ? null : t("datasets.accountRequired"),
			name: nameProblem,
			mailboxes: mailboxesFit ? null : t("datasets.mailboxesInvalid"),
			limit: isWholeNumber(parsedMax, 1000) ? null : t("datasets.emailLimitInvalid"),
			schedule: scheduleProblem,
		});
		if (!(complete && source)) return null;
		const common = {
			name: name.trim(),
			scheduleMinutes,
			projections: { jsonl, markdown },
			enabled,
		};
		const query = emailQuery.trim();
		if (source.kind === "gmail") {
			return {
				...common,
				instruction: `Keep up to ${parsedMax} Gmail messages matching ${query || "all mail"}.`,
				config: { schemaVersion: 1, query, maxMessages: parsedMax, includeBody: includeBodies },
			};
		}
		return {
			...common,
			instruction: `Keep up to ${parsedMax} messages from ${mailboxIds.join(", ")}.`,
			config: {
				schemaVersion: 1,
				mailboxIds,
				...(supportsQuery && query ? { query } : {}),
				maxMessages: parsedMax,
				includeBodies,
			},
		};
	}

	async function submit(): Promise<void> {
		if (saving) return;
		if (channelHistory || emailDataset) {
			const values = channelHistory ? channelValues() : emailValues();
			if (values) await save(values);
		} else if (compiled && preview) await save({ instruction: instruction.trim(), ...preview.draft });
	}

	const titles = TITLES[channelHistory ? "channel" : emailDataset ? "email" : "calendar"];

	const exportFields = (
		<>
			<Fieldset legend={t("datasets.projections")} hint={t("datasets.projectionsHelp")} layout="row">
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
			message={<FormMessage error={errors.refusal} />}
			footer={
				<FormFooter
					saving={saving}
					disabledReason={
						channelHistory || emailDataset || (compiled && preview) ? undefined : t("datasets.compileFirst")
					}
					saveLabel={dataset ? t("datasets.save") : t("datasets.create")}
					onCancel={onClose}
				/>
			}
		>
			{dataset ? (
				<KeyValue items={[{ label: t("datasets.account"), value: selectedAccount?.name ?? accountId }]} />
			) : (
				<Field {...errors.field("account")} required label={t("datasets.account")}>
					<ChoiceCards
						value={accountId}
						onChange={(nextAccountId) => {
							if (nextAccountId === accountId) return;
							setAccountId(nextAccountId);
							invalidate();
						}}
						options={accounts.map((account) => ({
							value: account.id,
							title: account.name,
							meta: accountSummary(account, channelSources),
						}))}
					/>
				</Field>
			)}
			{channelHistory ? (
				<>
					<Notice tone="neutral">{t("datasets.channelHelp")}</Notice>
					<TextField
						{...errors.field("name")}
						label={t("datasets.name")}
						value={name}
						onInput={setName}
						placeholder={t("datasets.channelNamePlaceholder")}
						required
					/>
					<TextField
						{...errors.field("channel")}
						label={t("datasets.channelId")}
						value={channelId}
						onInput={setChannelId}
						placeholder={t("datasets.channelIdPlaceholder")}
						mono
						required
					/>
					<TextField
						{...errors.field("thread")}
						label={t("datasets.threadId")}
						value={threadId}
						onInput={setThreadId}
						placeholder={t("datasets.threadIdPlaceholder")}
						mono
						required
					/>
					<div className="grid gap-4 sm:grid-cols-2">
						<TextField
							{...errors.field("limit")}
							label={t("datasets.limit")}
							type="number"
							value={limit}
							onInput={setLimit}
							hint={t("datasets.limitHelp")}
							required
						/>
						<TextField
							{...errors.field("schedule")}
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
					<TextField {...errors.field("name")} label={t("datasets.name")} value={name} onInput={setName} required />
					{selectedAccount?.kind === "himalaya" ? (
						<TextAreaField
							{...errors.field("mailboxes")}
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
							label={t("datasets.emailQuery")}
							value={emailQuery}
							onInput={setEmailQuery}
							hint={t("datasets.emailQueryHelp")}
							mono
						/>
					) : null}
					<div className="grid gap-4 sm:grid-cols-2">
						<TextField
							{...errors.field("limit")}
							label={t("datasets.emailLimit")}
							type="number"
							value={maxMessages}
							onInput={setMaxMessages}
							required
						/>
						<TextField
							{...errors.field("schedule")}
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
						{...errors.field("instruction")}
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
							{...errors.field("overrides")}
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
						<Button busy={compiling} onClick={() => void compile()}>
							{compiling ? t("datasets.compiling") : t("datasets.compile")}
						</Button>
					</Actions>
					{preview ? <DraftPreview preview={preview} compiled={compiled} outdated={checkedOnce} /> : null}
				</>
			)}
		</Dialog>
	);
}
