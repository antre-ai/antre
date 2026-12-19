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
	keys: SshKeyEntry[];
	loading: boolean;
	/** The action that runs, such as "delete-key:3". */
	busyAction: string;
	onGenerate: () => void;
	onImport: () => void;
	onDelete: (id: number) => void;
}

type GenerateFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "onGenerate">;

function GenerateForm({ drafts, onChange, busyAction, onGenerate }: GenerateFormProps): VNode {
	function submit(event: Event): void {
		event.preventDefault();
		onGenerate();
	}

	return (
		<form onSubmit={submit}>
			<Card
				title={t("settings:ssh.generateKey")}
				footer={
					<Button type="submit" variant="primary" busy={busyAction === "generate-key"}>
						{busyAction === "generate-key" ? t("settings:ssh.generating") : t("settings:ssh.generate")}
					</Button>
				}
			>
				<TextField
					label={t("settings:ssh.nameLabel")}
					placeholder="production-box"
					value={drafts.generateName}
					onInput={(generateName) => onChange({ generateName })}
				/>
			</Card>
		</form>
	);
}

type ImportFormProps = Pick<SshKeysProps, "drafts" | "onChange" | "busyAction" | "onImport">;

function ImportForm({ drafts, onChange, busyAction, onImport }: ImportFormProps): VNode {
	const { toImport } = drafts;

	function change(part: Partial<KeyImport>): void {
		onChange({ toImport: { ...toImport, ...part } });
	}

	function submit(event: Event): void {
		event.preventDefault();
		onImport();
	}

	return (
		<form onSubmit={submit}>
			<Card
				title={t("settings:ssh.importKey")}
				footer={
					<Button type="submit" busy={busyAction === "import-key"}>
						{busyAction === "import-key" ? t("settings:ssh.importing") : t("settings:ssh.importBtn")}
					</Button>
				}
			>
				<TextField
					label={t("settings:ssh.nameLabel")}
					placeholder="existing-deploy-key"
					value={toImport.name}
					onInput={(name) => change({ name })}
				/>
				<TextAreaField
					label={t("settings:ssh.privateKeyLabel")}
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
					value={toImport.passphrase}
					onInput={(passphrase) => change({ passphrase })}
				/>
			</Card>
		</form>
	);
}

interface KeyRowProps extends Pick<SshKeysProps, "busyAction" | "onDelete"> {
	entry: SshKeyEntry;
}

function KeyRow({ entry, busyAction, onDelete }: KeyRowProps): VNode {
	const usedBy = entry.target_count ?? 0;
	const deleting = busyAction === `delete-key:${entry.id}`;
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
			actions={
				<>
					<CopyButton text={entry.public_key || ""} label={t("settings:ssh.copyPublicKey")} />
					<Button
						variant="danger"
						size="sm"
						busy={deleting}
						disabledReason={usedBy > 0 ? t("settings:ssh.keyInUse") : undefined}
						onClick={() => onDelete(entry.id)}
					>
						{deleting ? t("settings:ssh.deleting") : t("common:actions.delete")}
					</Button>
				</>
			}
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
	const { drafts, onChange, keys, loading, busyAction, onGenerate, onImport, onDelete } = props;
	return (
		<>
			<p className="text-caption text-ink-muted">{t("settings:ssh.keysIntro")}</p>
			<Notice tone="neutral">
				<RichText text={t("settings:ssh.flow")} />
			</Notice>
			<GenerateForm {...{ drafts, onChange, busyAction, onGenerate }} />
			<ImportForm {...{ drafts, onChange, busyAction, onImport }} />
			{loading ? (
				<Loading label={t("settings:ssh.loadingKeys")} />
			) : keys.length === 0 ? (
				<EmptyState compact title={t("settings:ssh.noKeys")} />
			) : (
				<List label={t("settings:ssh.deployKeys")}>
					{keys.map((entry) => (
						<KeyRow key={entry.id} entry={entry} busyAction={busyAction} onDelete={onDelete} />
					))}
				</List>
			)}
		</>
	);
}
