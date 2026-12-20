import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { CopyButton } from "../../../components/ui/CopyButton";
import { RowFailure } from "../../../components/ui/Failures";
import type { FormErrors } from "../../../components/ui/form-errors";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { t } from "../../../i18n";
import { withReason } from "../../../refusal";
import { type Outcome, OutcomeMessage } from "./outcome";

export interface SshKeyEntry {
	id: number;
	name: string;
	fingerprint?: string;
	public_key?: string;
	encrypted?: boolean;
	target_count?: number;
}

export interface KeyImport {
	name: string;
	privateKey: string;
	passphrase: string;
}

/** The forms as typed. The section keeps them, so that they survive a look at the other tab. */
export interface KeyDrafts {
	generateName: string;
	toImport: KeyImport;
}

interface SshKeysProps {
	drafts: KeyDrafts;
	onChange: (part: Partial<KeyDrafts>) => void;
	/** Null until they are read. */
	keys: SshKeyEntry[] | null;
	/** Says that the keys could not be read. */
	loadNotice: VNode | null;
	/** The action that runs, such as "delete-key:3". */
	busyAction: string;
	outcome: Outcome | null;
	errors: FormErrors;
	onGenerate: () => void;
	onImport: () => void;
	onDelete: (entry: SshKeyEntry) => void;
}

type GenerateFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "outcome" | "errors" | "onGenerate">;

function GenerateForm({ drafts, onChange, busyAction, outcome, errors, onGenerate }: GenerateFormProps): VNode {
	function submit(event: Event): void {
		event.preventDefault();
		onGenerate();
	}

	return (
		<form noValidate onSubmit={submit}>
			<Card
				title={t("settings:ssh.generateKey")}
				footer={
					<>
						<OutcomeMessage outcome={outcome} place="generate" />
						<Button type="submit" variant="primary" busy={busyAction === "generate-key"}>
							{busyAction === "generate-key" ? t("settings:ssh.generating") : t("settings:ssh.generate")}
						</Button>
					</>
				}
			>
				<TextField
					label={t("settings:ssh.nameLabel")}
					{...errors.field("generateName")}
					required
					placeholder="production-box"
					value={drafts.generateName}
					onInput={(generateName) => onChange({ generateName })}
				/>
			</Card>
		</form>
	);
}

type ImportFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "outcome" | "errors" | "onImport">;

function ImportForm({ drafts, onChange, busyAction, outcome, errors, onImport }: ImportFormProps): VNode {
	const { toImport } = drafts;

	function change(part: Partial<KeyImport>): void {
		onChange({ toImport: { ...toImport, ...part } });
	}

	function submit(event: Event): void {
		event.preventDefault();
		onImport();
	}

	return (
		<form noValidate onSubmit={submit}>
			<Card
				title={t("settings:ssh.importKey")}
				footer={
					<>
						<OutcomeMessage outcome={outcome} place="import" />
						<Button type="submit" busy={busyAction === "import-key"}>
							{busyAction === "import-key" ? t("settings:ssh.importing") : t("settings:ssh.importBtn")}
						</Button>
					</>
				}
			>
				<TextField
					label={t("settings:ssh.nameLabel")}
					{...errors.field("importName")}
					required
					placeholder="existing-deploy-key"
					value={toImport.name}
					onInput={(name) => change({ name })}
				/>
				<TextAreaField
					label={t("settings:ssh.privateKeyLabel")}
					{...errors.field("privateKey")}
					required
					placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
					mono
					rows={6}
					autoComplete="off"
					spellcheck={false}
					value={toImport.privateKey}
					onInput={(privateKey) => change({ privateKey })}
				/>
				<TextField
					type="password"
					label={t("settings:ssh.passphrase")}
					hint={t("settings:ssh.passphraseHint")}
					value={toImport.passphrase}
					onInput={(passphrase) => change({ passphrase })}
				/>
			</Card>
		</form>
	);
}

interface KeyRowProps extends Pick<SshKeysProps, "busyAction" | "outcome" | "onDelete"> {
	entry: SshKeyEntry;
}

function KeyRow({ entry, busyAction, outcome, onDelete }: KeyRowProps): VNode {
	const usedBy = entry.target_count ?? 0;
	const deleting = busyAction === `delete-key:${entry.id}`;
	const refused = outcome?.place === `key:${entry.id}` ? outcome.refused : undefined;
	return (
		<ListRow
			title={entry.name}
			meta={
				<>
					<div>
						{t("settings:ssh.fingerprint")} <span className="font-code">{entry.fingerprint}</span>
					</div>
					<div>
						{entry.encrypted ? t("settings:ssh.encrypted") : t("settings:ssh.plaintext")}
						{usedBy > 0 ? t("settings:ssh.usedBy", { count: usedBy }) : ""}
					</div>
				</>
			}
			nameActions
			actions={
				<>
					<CopyButton text={entry.public_key || ""} label={t("settings:ssh.copyPublicKey")} />
					<Button
						variant="danger"
						size="sm"
						busy={deleting}
						disabledReason={usedBy > 0 ? t("settings:ssh.keyInUse") : undefined}
						onClick={() => onDelete(entry)}
					>
						{deleting ? t("settings:ssh.deleting") : t("common:actions.delete")}
					</Button>
				</>
			}
			error={refused ? <RowFailure>{withReason(refused.failed, refused.reason)}</RowFailure> : null}
		>
			<CodeBlock
				label={t("settings:ssh.publicKey", { name: entry.name })}
				text={entry.public_key || ""}
				wrap
				copy={false}
			/>
		</ListRow>
	);
}

export function SshKeys(props: SshKeysProps): VNode {
	const { drafts, onChange, keys, loadNotice, busyAction, outcome, errors, onGenerate, onImport, onDelete } = props;
	return (
		<>
			{keys === null && !loadNotice ? <Loading label={t("settings:ssh.loadingKeys")} /> : null}
			{keys?.length === 0 && !loadNotice ? <EmptyState compact title={t("settings:ssh.noKeys")} /> : null}
			{keys?.length ? (
				<List label={t("settings:ssh.deployKeys")}>
					{keys.map((entry) => (
						<KeyRow key={entry.id} {...{ entry, busyAction, outcome, onDelete }} />
					))}
				</List>
			) : null}
			{loadNotice}
			<Notice tone="neutral">
				<RichText text={t("settings:ssh.flow")} />
			</Notice>
			<GenerateForm {...{ drafts, onChange, busyAction, outcome, errors, onGenerate }} />
			<ImportForm {...{ drafts, onChange, busyAction, outcome, errors, onImport }} />
		</>
	);
}
