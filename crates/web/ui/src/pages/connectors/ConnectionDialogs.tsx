// The forms that add or change a connection, one per kind of source.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Checkbox } from "../../components/ui/Checkbox";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { Dialog } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
import { Field, Fieldset } from "../../components/ui/Field";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { EmptyState } from "../../components/ui/States";
import { useTranslation } from "../../i18n";
import type {
	CalDavConnectorAccount,
	ChannelHistoryConnectorAccount,
	ConnectorChannelSource,
	GmailConnectorAccount,
	HimalayaBackend,
	HimalayaConnectorAccount,
} from "../../types/connector";
import { accountSummary, channelSummary, HIMALAYA_BACKENDS } from "./account-summary";
import { FormFooter } from "./FormFooter";
import { changeThenReload, connectorRpc } from "./rpc";

interface EmailConnectionDialogProps {
	kind: "gmail" | "himalaya";
	account: GmailConnectorAccount | HimalayaConnectorAccount | null;
	onClose: () => void;
	onSaved: () => Promise<void>;
}

export function EmailConnectionDialog({ kind, account, onClose, onSaved }: EmailConnectionDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [name, setName] = useState(account?.name ?? "");
	const himalaya = account?.kind === "himalaya" ? account : null;
	const [accountName, setAccountName] = useState(himalaya?.himalayaAccountName ?? "");
	const [backend, setBackend] = useState<HimalayaBackend>(himalaya?.himalayaBackend ?? "imap");
	const [enabled, setEnabled] = useState(account?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const errors = useFormErrors();

	async function submit(): Promise<void> {
		const complete = errors.accept({
			name: name.trim() ? null : t("connections.nameRequired"),
			account: kind === "gmail" || accountName.trim() ? null : t("connections.himalayaAccountRequired"),
		});
		if (!complete) return;
		setSaving(true);
		const values = { name: name.trim(), enabled };
		const refused = await changeThenReload(
			() => {
				if (account) return connectorRpc("connectors.accounts.update", { id: account.id, ...values });
				if (kind === "gmail") return connectorRpc("connectors.accounts.add", { kind, ...values });
				return connectorRpc("connectors.accounts.add", {
					kind,
					...values,
					himalayaAccountName: accountName.trim(),
					himalayaBackend: backend,
				});
			},
			onSaved,
			t("connections.saved"),
		);
		setSaving(false);
		if (refused) errors.refuse(refused);
		else onClose();
	}

	const titles =
		kind === "gmail"
			? { add: "connections.addGmailTitle", edit: "connections.editGmailTitle" }
			: { add: "connections.addHimalayaTitle", edit: "connections.editHimalayaTitle" };

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={t(titles[account ? "edit" : "add"])}
			message={<FormMessage error={errors.refusal} />}
			footer={
				<FormFooter
					saving={saving}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			{kind === "gmail" ? <Notice tone="neutral">{t("connections.gmailCredentialHelp")}</Notice> : null}
			<TextField
				{...errors.field("name")}
				label={t("connections.name")}
				value={name}
				onInput={setName}
				placeholder={t("connections.emailNamePlaceholder")}
				required
			/>
			{kind === "himalaya" && account ? (
				<KeyValue
					items={[
						{ label: t("connections.himalayaAccount"), value: accountName },
						{
							label: t("connections.himalayaBackend"),
							value: HIMALAYA_BACKENDS.find(({ value }) => value === backend)?.label ?? backend,
						},
					]}
				/>
			) : kind === "himalaya" ? (
				<>
					<TextField
						{...errors.field("account")}
						label={t("connections.himalayaAccount")}
						value={accountName}
						onInput={setAccountName}
						mono
						required
					/>
					<SelectField
						label={t("connections.himalayaBackend")}
						value={backend}
						onChange={setBackend}
						options={HIMALAYA_BACKENDS}
					/>
				</>
			) : null}
			<Checkbox label={t("connections.enabled")} checked={enabled} onChange={setEnabled} />
		</Dialog>
	);
}

interface CalDavConnectionDialogProps {
	account: CalDavConnectorAccount | null;
	onClose: () => void;
	onSaved: () => Promise<void>;
}

enum HttpProtocol {
	Http = "http:",
	Https = "https:",
}

function parseHttpProtocol(protocol: string): HttpProtocol | null {
	switch (protocol) {
		case HttpProtocol.Http:
			return HttpProtocol.Http;
		case HttpProtocol.Https:
			return HttpProtocol.Https;
		default:
			return null;
	}
}

export function CalDavConnectionDialog({ account, onClose, onSaved }: CalDavConnectionDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [name, setName] = useState(account?.name ?? "");
	const [serverUrl, setServerUrl] = useState(account?.serverUrl ?? "https://");
	const [username, setUsername] = useState(account?.username ?? "");
	const [password, setPassword] = useState("");
	const [timeout, setTimeoutValue] = useState(String(account?.timeoutSeconds ?? 30));
	const [allowInsecureHttp, setAllowInsecureHttp] = useState(account?.allowInsecureHttp ?? false);
	const [allowPrivateNetwork, setAllowPrivateNetwork] = useState(account?.allowPrivateNetwork ?? false);
	const [enabled, setEnabled] = useState(account?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const errors = useFormErrors();
	const managed = account?.managed ? account : null;

	function addressProblem(): string | null {
		// The field starts with the scheme.
		if (/^(?:https:\/\/)?$/.test(serverUrl.trim())) return t("connections.serverUrlRequired");
		let parsed: URL;
		try {
			parsed = new URL(serverUrl.trim());
		} catch {
			return t("connections.invalidUrl");
		}
		const protocol = parseHttpProtocol(parsed.protocol);
		if (protocol === null) return t("connections.invalidUrl");
		if (parsed.search || parsed.hash) return t("connections.urlSuffixUnsupported");
		return protocol === HttpProtocol.Http && !allowInsecureHttp ? t("connections.httpsRequired") : null;
	}

	async function submit(): Promise<void> {
		const timeoutSeconds = Number(timeout);
		const inTime = Number.isSafeInteger(timeoutSeconds) && timeoutSeconds > 0 && timeoutSeconds <= 300;
		const complete = errors.accept({
			name: name.trim() ? null : t("connections.nameRequired"),
			server: addressProblem(),
			username: username.trim() ? null : t("connections.usernameRequired"),
			password: account || password ? null : t("connections.passwordRequired"),
			timeout: inTime ? null : t("connections.timeoutInvalid"),
		});
		if (!complete) {
			// The form of a managed connection has no field for the address, only the box that allows HTTP.
			if (managed) errors.refuse(addressProblem() ?? t("connections.timeoutInvalid"));
			return;
		}
		setSaving(true);
		const values = {
			name: name.trim(),
			serverUrl: serverUrl.trim(),
			username: username.trim(),
			timeoutSeconds,
			allowInsecureHttp,
			allowPrivateNetwork,
			enabled,
		};
		const refused = await changeThenReload(
			() =>
				account
					? connectorRpc("connectors.accounts.update", {
							id: account.id,
							...values,
							...(password ? { password } : {}),
						})
					: connectorRpc("connectors.accounts.add", { kind: "caldav", ...values, password }),
			onSaved,
			t("connections.saved"),
		);
		setSaving(false);
		if (refused) errors.refuse(refused);
		else onClose();
	}

	const networkFields = (
		<>
			<Checkbox label={t("connections.allowHttp")} checked={allowInsecureHttp} onChange={setAllowInsecureHttp} />
			<Checkbox label={t("connections.allowPrivate")} checked={allowPrivateNetwork} onChange={setAllowPrivateNetwork} />
		</>
	);

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={account ? t("connections.editTitle") : t("connections.addTitle")}
			message={<FormMessage error={errors.refusal} />}
			footer={
				<FormFooter
					saving={saving}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			{managed ? (
				<>
					<Notice tone="neutral">{t("connections.managedHelp")}</Notice>
					<KeyValue
						items={[
							{ label: t("connections.name"), value: name },
							{ label: t("connections.serverUrl"), value: serverUrl, mono: true },
							{ label: t("connections.username"), value: username },
							{ label: t("connections.timeout"), value: timeout },
							{
								label: t("datasets.previewEnabled"),
								value: t(enabled ? "status.connectionEnabled" : "status.connectionDisabled"),
							},
						]}
					/>
					<Fieldset legend={t("connections.advanced")}>{networkFields}</Fieldset>
				</>
			) : (
				<>
					<TextField
						{...errors.field("name")}
						label={t("connections.name")}
						value={name}
						onInput={setName}
						placeholder={t("connections.namePlaceholder")}
						required
					/>
					<TextField
						{...errors.field("server")}
						label={t("connections.serverUrl")}
						value={serverUrl}
						onInput={setServerUrl}
						placeholder="https://caldav.example.com"
						hint={t("connections.serverHelp")}
						autoComplete="url"
						mono
						required
					/>
					<TextField
						{...errors.field("username")}
						label={t("connections.username")}
						value={username}
						onInput={setUsername}
						autoComplete="username"
						required
					/>
					<TextField
						{...errors.field("password")}
						label={t("connections.password")}
						type="password"
						value={password}
						onInput={setPassword}
						autoComplete="new-password"
						hint={account ? t("connections.passwordEditHelp") : undefined}
						required={!account}
					/>
					<Checkbox label={t("connections.enabled")} checked={enabled} onChange={setEnabled} />
					<Disclosure label={t("connections.advanced")}>
						<div className="flex flex-col gap-4">
							<TextField
								{...errors.field("timeout")}
								label={t("connections.timeout")}
								type="number"
								value={timeout}
								onInput={setTimeoutValue}
							/>
							{networkFields}
						</div>
					</Disclosure>
				</>
			)}
		</Dialog>
	);
}

interface ChannelConnectionDialogProps {
	account: ChannelHistoryConnectorAccount | null;
	sources: ConnectorChannelSource[];
	onClose: () => void;
	onSaved: () => Promise<void>;
}

export function ChannelConnectionDialog({ account, sources, onClose, onSaved }: ChannelConnectionDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const initialSource = account
		? sources.find(
				(source) => source.channelType === account.channelType && source.accountId === account.channelAccountId,
			)
		: sources[0];
	const [name, setName] = useState(account?.name ?? "");
	const [sourceKey, setSourceKey] = useState(
		initialSource ? `${initialSource.channelType}:${initialSource.accountId}` : "",
	);
	const [enabled, setEnabled] = useState(account?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const errors = useFormErrors();

	async function submit(): Promise<void> {
		const source = sources.find((candidate) => `${candidate.channelType}:${candidate.accountId}` === sourceKey);
		const complete = errors.accept({
			name: name.trim() ? null : t("connections.nameRequired"),
			source: account || source ? null : t("connections.channelSourceRequired"),
		});
		if (!complete) return;
		setSaving(true);
		const values = { name: name.trim(), enabled };
		const refused = await changeThenReload(
			async () => {
				if (account) return connectorRpc("connectors.accounts.update", { id: account.id, ...values });
				if (!source) return;
				return connectorRpc("connectors.accounts.add", {
					kind: "channel_history",
					...values,
					channelType: source.channelType,
					channelAccountId: source.accountId,
				});
			},
			onSaved,
			t("connections.saved"),
		);
		setSaving(false);
		if (refused) errors.refuse(refused);
		else onClose();
	}

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={account ? t("connections.editChannelTitle") : t("connections.addChannelTitle")}
			message={<FormMessage error={errors.refusal} />}
			footer={
				<FormFooter
					saving={saving}
					disabledReason={!account && sources.length === 0 ? t("connections.noChannelSources") : undefined}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			<TextField
				{...errors.field("name")}
				label={t("connections.name")}
				value={name}
				onInput={setName}
				placeholder={t("connections.channelNamePlaceholder")}
				required
			/>
			{account ? (
				<KeyValue items={[{ label: t("connections.channelSource"), value: accountSummary(account, sources) }]} />
			) : (
				<Field
					{...errors.field("source")}
					label={t("connections.channelSource")}
					hint={t("connections.channelSourceHelp")}
				>
					{sources.length === 0 ? (
						<EmptyState compact title={t("connections.noChannelSources")} />
					) : (
						<ChoiceCards
							value={sourceKey}
							onChange={setSourceKey}
							options={sources.map((source) => ({
								value: `${source.channelType}:${source.accountId}`,
								title: source.displayName,
								meta: channelSummary(source.channelType, source.accountId),
							}))}
						/>
					)}
				</Field>
			)}
			<Checkbox label={t("connections.enabled")} checked={enabled} onChange={setEnabled} />
		</Dialog>
	);
}
