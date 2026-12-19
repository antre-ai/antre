import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { CopyButton } from "../../../components/ui/CopyButton";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { t } from "../../../i18n";
import { NotLoaded, Refused } from "../FailureNotice";
import type { Failure } from "../refusal";
import { type Outcome, OutcomeMessage, useWrongField, wrongReason } from "./outcome";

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
	loadFailure: Failure | null;
	onReload: () => void;
	/** The action that runs, such as "delete-key:3". */
	busyAction: string;
	outcome: Outcome | null;
	onGenerate: () => void;
	onImport: () => void;
	onDelete: (entry: SshKeyEntry) => void;
}

type GenerateFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "outcome" | "onGenerate">;

function GenerateForm({ drafts, onChange, busyAction, outcome, onGenerate }: GenerateFormProps): VNode {
	const form = useWrongField(outcome);

	function submit(event: Event): void {
		event.preventDefault();
		onGenerate();
	}

	return (
		<form ref={form} onSubmit={submit}>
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
					error={wrongReason(outcome, "generateName")}
					placeholder="production-box"
					value={drafts.generateName}
					onInput={(generateName) => onChange({ generateName })}
				/>
			</Card>
		</form>
	);
}

type ImportFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "outcome" | "onImport">;

function ImportForm({ drafts, onChange, busyAction, outcome, onImport }: ImportFormProps): VNode {
	const { toImport } = drafts;
	const form = useWrongField(outcome);

	function change(part: Partial<KeyImport>): void {
		onChange({ toImport: { ...toImport, ...part } });
	}

	function submit(event: Event): void {
		event.preventDefault();
		onImport();
	}

	return (
		<form ref={form} onSubmit={submit}>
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
					error={wrongReason(outcome, "importName")}
					placeholder="existing-deploy-key"
					value={toImport.name}
					onInput={(name) => change({ name })}
				/>
				<TextAreaField
					label={t("settings:ssh.privateKeyLabel")}
					error={wrongReason(outcome, "privateKey")}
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
	const failure = outcome?.place === `key:${entry.id}` ? outcome.failure : undefined;
	return (
		<ListRow
			id={`ssh-key-${entry.id}`}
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
		>
			<div className="flex flex-col gap-2">
				{failure ? <Refused failure={failure} /> : null}
				<CodeBlock
					label={t("settings:ssh.publicKey", { name: entry.name })}
					text={entry.public_key || ""}
					wrap
					copy={false}
				/>
			</div>
		</ListRow>
	);
}

export function SshKeys(props: SshKeysProps): VNode {
	const { drafts, onChange, keys, loadFailure, onReload, busyAction, outcome, onGenerate, onImport, onDelete } = props;
	return (
		<>
			{keys === null && !loadFailure ? <Loading label={t("settings:ssh.loadingKeys")} /> : null}
			{keys?.length === 0 && !loadFailure ? <EmptyState compact title={t("settings:ssh.noKeys")} /> : null}
			{keys?.length ? (
				<List label={t("settings:ssh.deployKeys")}>
					{keys.map((entry) => (
						<KeyRow key={entry.id} {...{ entry, busyAction, outcome, onDelete }} />
					))}
				</List>
			) : null}
			<NotLoaded failure={loadFailure} onRetry={onReload} />
			<Notice tone="neutral">
				<RichText text={t("settings:ssh.flow")} />
			</Notice>
			<GenerateForm {...{ drafts, onChange, busyAction, outcome, onGenerate }} />
			<ImportForm {...{ drafts, onChange, busyAction, outcome, onImport }} />
		</>
	);
}
