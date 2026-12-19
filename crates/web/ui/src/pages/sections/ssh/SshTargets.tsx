import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions, Card } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { MenuButton, type MenuItem, type MenuSpec } from "../../../components/ui/Menu";
import { SelectField } from "../../../components/ui/Select";
import { EmptyState, Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { t } from "../../../i18n";
import { type SshFailure, sshFailureHint } from "../../nodes/doctor-text";
import { NotLoaded, Refused } from "../FailureNotice";
import type { Failure } from "../refusal";
import { type Outcome, OutcomeMessage, useWrongField, wrongReason } from "./outcome";
import type { SshKeyEntry } from "./SshKeys";

export interface SshTargetEntry {
	id: number;
	label: string;
	target: string;
	port?: number;
	auth_mode?: string;
	key_name?: string;
	known_host?: string;
	is_default?: boolean;
}

export interface TestResult extends SshFailure {
	reachable?: boolean;
	stderr?: string;
}

/** What to do about a failed test or, when the server has no advice, what ssh said. */
export function failureReason(result: TestResult): string {
	return sshFailureHint(result) || result.stderr?.trim() || "";
}

/** The fields of a new target, as typed. */
export interface TargetDraft {
	label: string;
	target: string;
	port: string;
	authMode: string;
	keyId: string;
	knownHost: string;
	isDefault: boolean;
}

interface TargetFormProps {
	draft: TargetDraft;
	keys: SshKeyEntry[];
	busyAction: string;
	outcome: Outcome | null;
	onChange: (part: Partial<TargetDraft>) => void;
	onScan: () => void;
	onSubmit: () => void;
}

function TargetForm({ draft, keys, busyAction, outcome, onChange, onScan, onSubmit }: TargetFormProps): VNode {
	const form = useWrongField(outcome);
	const managed = draft.authMode === "managed";
	const needsKey = managed && keys.length === 0;

	function submit(event: Event): void {
		event.preventDefault();
		onSubmit();
	}

	return (
		<form ref={form} onSubmit={submit}>
			<Card
				title={t("settings:ssh.newTarget")}
				footer={
					<>
						<OutcomeMessage outcome={outcome} place="target" />
						<Button
							type="submit"
							variant="primary"
							busy={busyAction === "create-target"}
							disabledReason={needsKey ? t("settings:ssh.needKey") : undefined}
						>
							{busyAction === "create-target" ? t("common:actions.saving") : t("settings:ssh.addTarget")}
						</Button>
					</>
				}
			>
				<TextField
					label={t("settings:ssh.labelLabel")}
					error={wrongReason(outcome, "label")}
					placeholder="prod-box"
					value={draft.label}
					onInput={(label) => onChange({ label })}
				/>
				<TextField
					label={t("settings:ssh.hostLabel")}
					error={wrongReason(outcome, "host")}
					placeholder="deploy@example.com"
					value={draft.target}
					onInput={(target) => onChange({ target })}
				/>
				<div className="grid items-start gap-4 sm:grid-cols-2">
					<TextField
						type="number"
						label={t("settings:ssh.portLabel")}
						error={wrongReason(outcome, "port")}
						min={1}
						max={65535}
						placeholder="22"
						value={draft.port}
						onInput={(port) => onChange({ port })}
					/>
					<SelectField
						label={t("settings:ssh.authLabel")}
						value={draft.authMode}
						onChange={(authMode) => onChange({ authMode })}
						options={[
							{ value: "managed", label: t("settings:ssh.managedKey") },
							{ value: "system", label: t("settings:ssh.systemOpenssh") },
						]}
					/>
				</div>
				<TextAreaField
					label={t("settings:ssh.knownHostLabel")}
					hint={<RichText text={t("settings:ssh.knownHostHint")} />}
					placeholder={t("settings:ssh.knownHostPlaceholder")}
					mono
					value={draft.knownHost}
					onInput={(knownHost) => onChange({ knownHost })}
				/>
				<Actions>
					<Button size="sm" busy={busyAction === "scan-create-target"} onClick={onScan}>
						{busyAction === "scan-create-target" ? t("settings:ssh.scanning") : t("settings:ssh.scanHostKey")}
					</Button>
					<OutcomeMessage outcome={outcome} place="scan" />
				</Actions>
				{managed ? (
					<SelectField
						label={t("settings:ssh.keySelectLabel")}
						error={wrongReason(outcome, "key")}
						hint={needsKey ? t("settings:ssh.needKey") : undefined}
						value={draft.keyId}
						onChange={(keyId) => onChange({ keyId })}
						options={[
							{ value: "", label: t("settings:ssh.chooseManagedKey") },
							...keys.map((entry) => ({ value: String(entry.id), label: entry.name })),
						]}
					/>
				) : null}
				<Checkbox
					label={t("settings:ssh.setDefaultTarget")}
					checked={draft.isDefault}
					onChange={(isDefault) => onChange({ isDefault })}
				/>
			</Card>
		</form>
	);
}

interface TargetActions {
	onTest: (id: number) => void;
	onPin: (entry: SshTargetEntry) => void;
	onClearPin: (entry: SshTargetEntry) => void;
	onMakeDefault: (id: number) => void;
	onDelete: (entry: SshTargetEntry) => void;
}

interface TargetRowProps extends TargetActions {
	entry: SshTargetEntry;
	result: TestResult | undefined;
	busyAction: string;
	failure: Failure | undefined;
}

function TestOutcome({ result }: { result: TestResult }): VNode {
	const reason = result.reachable ? "" : failureReason(result);
	return (
		<div className="flex flex-col items-start gap-1">
			<Badge tone={result.reachable ? "ok" : "error"} icon={result.reachable ? "check" : "warn"}>
				{result.reachable ? t("settings:ssh.reachable") : t("settings:ssh.unreachable")}
			</Badge>
			{reason ? <p className="text-caption text-ink-muted whitespace-pre-line">{reason}</p> : null}
		</div>
	);
}

function targetMenu(entry: SshTargetEntry, actions: TargetActions): MenuSpec {
	const items: MenuItem[] = [
		{
			id: "pin",
			icon: "pin",
			label: entry.known_host ? t("settings:ssh.refreshPin") : t("settings:ssh.scanPin"),
			onSelect: () => actions.onPin(entry),
		},
	];
	if (entry.known_host) {
		items.push({
			id: "clear-pin",
			icon: "x",
			label: t("settings:ssh.clearPin"),
			onSelect: () => actions.onClearPin(entry),
		});
	}
	if (!entry.is_default) {
		items.push({
			id: "default",
			icon: "star",
			label: t("settings:ssh.makeDefault"),
			onSelect: () => actions.onMakeDefault(entry.id),
		});
	}
	items.push({
		id: "delete",
		icon: "trash",
		label: t("common:actions.delete"),
		danger: true,
		separatorBefore: true,
		onSelect: () => actions.onDelete(entry),
	});
	return { label: t("chat:a11y.actionsFor", { name: entry.label }), items };
}

function TargetRow({ entry, result, busyAction, failure, ...actions }: TargetRowProps): VNode {
	const testing = busyAction === `test-target:${entry.id}`;
	// What the menu started; the test shows its progress on its own button.
	const progress: Record<string, string> = {
		[`pin-target:${entry.id}`]: t("settings:ssh.scanning"),
		[`clear-pin:${entry.id}`]: t("settings:ssh.clearing"),
		[`default-target:${entry.id}`]: t("common:actions.saving"),
		[`delete-target:${entry.id}`]: t("settings:ssh.deleting"),
	};
	const running = progress[busyAction];
	return (
		<ListRow
			id={`ssh-target-${entry.id}`}
			title={entry.label}
			badges={
				<>
					{entry.is_default ? <Badge tone="ok">{t("settings:ssh.default")}</Badge> : null}
					<Badge>{entry.auth_mode === "managed" ? t("settings:ssh.managedKey") : t("settings:ssh.systemSsh")}</Badge>
					{entry.known_host ? (
						<Badge tone="ok">{t("settings:ssh.hostPinned")}</Badge>
					) : (
						<Badge tone="warn">{t("settings:ssh.globalKnownHosts")}</Badge>
					)}
				</>
			}
			meta={
				<>
					<div className="font-code">
						{entry.target}
						{entry.port ? `:${entry.port}` : ""}
					</div>
					<div>
						{entry.key_name ? t("settings:ssh.keyName", { name: entry.key_name }) : t("settings:ssh.localConfig")}
					</div>
				</>
			}
			trailing={running}
			actions={
				<>
					<Button size="sm" busy={testing} onClick={() => actions.onTest(entry.id)}>
						{testing ? t("settings:ssh.testing") : t("settings:config.testBtn")}
					</Button>
					<MenuButton
						label={t("chat:a11y.actionsFor", { name: entry.label })}
						getMenu={() => targetMenu(entry, actions)}
					/>
				</>
			}
		>
			{result || failure ? (
				<div className="flex flex-col gap-2">
					{result ? <TestOutcome result={result} /> : null}
					{failure ? <Refused failure={failure} /> : null}
				</div>
			) : null}
		</ListRow>
	);
}

interface SshTargetsProps extends Omit<TargetFormProps, "keys">, TargetActions {
	/** Null until they are read, like the targets. */
	keys: SshKeyEntry[] | null;
	targets: SshTargetEntry[] | null;
	loadFailure: Failure | null;
	onReload: () => void;
	results: Record<number, TestResult>;
}

export function SshTargets(props: SshTargetsProps): VNode {
	const { draft, keys, busyAction, outcome, onChange, onScan, onSubmit, targets, loadFailure, onReload, ...row } =
		props;
	const { results, ...actions } = row;
	return (
		<>
			<p className="text-caption text-ink-muted">{t("settings:ssh.targetsIntro")}</p>
			{targets === null && !loadFailure ? <Loading label={t("settings:ssh.loadingTargets")} /> : null}
			{targets?.length === 0 && !loadFailure ? <EmptyState compact title={t("settings:ssh.noTargets")} /> : null}
			{targets?.length ? (
				<List label={t("settings:ssh.targets")}>
					{targets.map((entry) => (
						<TargetRow
							key={entry.id}
							entry={entry}
							result={results[entry.id]}
							busyAction={busyAction}
							failure={outcome?.place === `target:${entry.id}` ? outcome.failure : undefined}
							{...actions}
						/>
					))}
				</List>
			) : null}
			<NotLoaded failure={loadFailure} onRetry={onReload} />
			<TargetForm {...{ draft, keys: keys ?? [], busyAction, outcome, onChange, onScan, onSubmit }} />
		</>
	);
}
