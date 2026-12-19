// The forms that add or change a connection, one per kind of source.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Checkbox } from "../../components/ui/Checkbox";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { Dialog } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
import { Field } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { SelectField, type SelectOption } from "../../components/ui/Select";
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
import { showToast } from "../../ui";
import { FormFooter } from "./FormFooter";
import { connectorRpc } from "./rpc";

interface EmailConnectionDialogProps {
	kind: "gmail" | "himalaya";
	account: GmailConnectorAccount | HimalayaConnectorAccount | null;
	onClose: () => void;
	onSaved: () => Promise<void>;
}

const HIMALAYA_BACKENDS: Array<SelectOption<HimalayaBackend>> = [
	{ value: "imap", label: "IMAP" },
	{ value: "jmap", label: "JMAP" },
	{ value: "gmail", label: "Gmail API" },
	{ value: "msgraph", label: "Microsoft Graph" },
	{ value: "maildir", label: "Maildir" },
	{ value: "m2dir", label: "M2dir" },
];

export function EmailConnectionDialog({ kind, account, onClose, onSaved }: EmailConnectionDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [name, setName] = useState(account?.name ?? "");
	const himalaya = account?.kind === "himalaya" ? account : null;
	const [accountName, setAccountName] = useState(himalaya?.himalayaAccountName ?? "");
	const [backend, setBackend] = useState<HimalayaBackend>(himalaya?.himalayaBackend ?? "imap");
	const [enabled, setEnabled] = useState(account?.enabled ?? true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(): Promise<void> {
		if (!name.trim() || (kind === "himalaya" && !accountName.trim())) {
			setError(t("connections.emailRequired"));
			return;
		}
		setSaving(true);
		setError(null);
		try {
			if (account) {
				await connectorRpc("connectors.accounts.update", {
					id: account.id,
					name: name.trim(),
					enabled,
				});
			} else if (kind === "gmail") {
				await connectorRpc("connectors.accounts.add", { kind, name: name.trim(), enabled });
			} else {
				await connectorRpc("connectors.accounts.add", {
					kind,
					name: name.trim(),
					himalayaAccountName: accountName.trim(),
					himalayaBackend: backend,
					enabled,
				});
			}
			await onSaved();
			showToast(t("connections.saved"), "success");
			onClose();
		} catch (caught: unknown) {
			setError(caught instanceof Error ? caught.message : String(caught));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={t(kind === "gmail" ? "connections.addGmailTitle" : "connections.addHimalayaTitle")}
			footer={
				<FormFooter
					error={error}
					saving={saving}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			{kind === "gmail" ? <Notice tone="neutral">{t("connections.gmailCredentialHelp")}</Notice> : null}
			<TextField
				id="connector-email-connection-name"
				label={t("connections.name")}
				value={name}
				onInput={setName}
				placeholder={t("connections.emailNamePlaceholder")}
				required
			/>
			{kind === "himalaya" ? (
				<>
					<TextField
						id="connector-himalaya-account"
						label={t("connections.himalayaAccount")}
						value={accountName}
						onInput={setAccountName}
						required
						disabled={Boolean(account)}
					/>
					<SelectField
						id="connector-himalaya-backend"
						label={t("connections.himalayaBackend")}
						value={backend}
						onChange={setBackend}
						options={HIMALAYA_BACKENDS}
						disabled={Boolean(account)}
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
	const [error, setError] = useState<string | null>(null);
	const managed = account?.managed === true;

	function validate(): number | null {
		if (!(name.trim() && serverUrl.trim() && username.trim() && (account || password))) {
			setError(t("connections.required"));
			return null;
		}
		let parsed: URL;
		try {
			parsed = new URL(serverUrl.trim());
		} catch {
			setError(t("connections.invalidUrl"));
			return null;
		}
		const protocol = parseHttpProtocol(parsed.protocol);
		if (protocol === null) {
			setError(t("connections.invalidUrl"));
			return null;
		}
		if (parsed.search || parsed.hash) {
			setError(t("connections.urlSuffixUnsupported"));
			return null;
		}
		if (protocol === HttpProtocol.Http && !allowInsecureHttp) {
			setError(t("connections.httpsRequired"));
			return null;
		}
		const timeoutSeconds = Number(timeout);
		if (!(Number.isSafeInteger(timeoutSeconds) && timeoutSeconds > 0 && timeoutSeconds <= 300)) {
			setError(t("connections.timeoutInvalid"));
			return null;
		}
		return timeoutSeconds;
	}

	async function submit(): Promise<void> {
		const timeoutSeconds = validate();
		if (timeoutSeconds === null) return;
		setSaving(true);
		setError(null);
		let saved = false;
		try {
			if (account) {
				await connectorRpc("connectors.accounts.update", {
					id: account.id,
					name: name.trim(),
					serverUrl: serverUrl.trim(),
					username: username.trim(),
					...(password ? { password } : {}),
					timeoutSeconds,
					allowInsecureHttp,
					allowPrivateNetwork,
					enabled,
				});
			} else {
				await connectorRpc("connectors.accounts.add", {
					kind: "caldav",
					name: name.trim(),
					serverUrl: serverUrl.trim(),
					username: username.trim(),
					password,
					timeoutSeconds,
					allowInsecureHttp,
					allowPrivateNetwork,
					enabled,
				});
			}
			saved = true;
			await onSaved();
			showToast(t("connections.saved"), "success");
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

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={account ? t("connections.editTitle") : t("connections.addTitle")}
			footer={
				<FormFooter
					error={error}
					saving={saving}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			{managed ? <Notice tone="neutral">{t("connections.managedHelp")}</Notice> : null}
			<TextField
				id="connector-connection-name"
				label={t("connections.name")}
				value={name}
				onInput={setName}
				placeholder={t("connections.namePlaceholder")}
				required
				disabled={managed}
			/>
			<TextField
				id="connector-server-url"
				label={t("connections.serverUrl")}
				value={serverUrl}
				onInput={setServerUrl}
				placeholder="https://caldav.example.com"
				hint={t("connections.serverHelp")}
				autoComplete="url"
				mono
				required
				disabled={managed}
			/>
			<TextField
				id="connector-username"
				label={t("connections.username")}
				value={username}
				onInput={setUsername}
				autoComplete="username"
				required
				disabled={managed}
			/>
			<TextField
				id="connector-password"
				label={t("connections.password")}
				type="password"
				value={password}
				onInput={setPassword}
				autoComplete="new-password"
				hint={account ? t("connections.passwordEditHelp") : undefined}
				required={!account}
				disabled={managed}
			/>
			<Checkbox label={t("connections.enabled")} checked={enabled} onChange={setEnabled} disabled={managed} />
			<Disclosure label={t("connections.advanced")}>
				<div className="flex flex-col gap-4">
					<TextField
						id="connector-timeout"
						label={t("connections.timeout")}
						type="number"
						value={timeout}
						onInput={setTimeoutValue}
						disabled={managed}
					/>
					<Checkbox label={t("connections.allowHttp")} checked={allowInsecureHttp} onChange={setAllowInsecureHttp} />
					<Checkbox
						label={t("connections.allowPrivate")}
						checked={allowPrivateNetwork}
						onChange={setAllowPrivateNetwork}
					/>
				</div>
			</Disclosure>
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
	const [error, setError] = useState<string | null>(null);

	async function submit(): Promise<void> {
		const source = sources.find((candidate) => `${candidate.channelType}:${candidate.accountId}` === sourceKey);
		if (!(name.trim() && (account || source))) {
			setError(t("connections.channelRequired"));
			return;
		}
		setSaving(true);
		setError(null);
		let saved = false;
		try {
			if (account) {
				await connectorRpc("connectors.accounts.update", { id: account.id, name: name.trim(), enabled });
			} else if (source) {
				await connectorRpc("connectors.accounts.add", {
					kind: "channel_history",
					name: name.trim(),
					channelType: source.channelType,
					channelAccountId: source.accountId,
					enabled,
				});
			}
			saved = true;
			await onSaved();
			showToast(t("connections.saved"), "success");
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

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void submit()}
			title={account ? t("connections.editChannelTitle") : t("connections.addChannelTitle")}
			footer={
				<FormFooter
					error={error}
					saving={saving}
					disabled={!account && sources.length === 0}
					saveLabel={account ? t("connections.save") : t("connections.create")}
					onCancel={onClose}
				/>
			}
		>
			<TextField
				id="connector-channel-connection-name"
				label={t("connections.name")}
				value={name}
				onInput={setName}
				placeholder={t("connections.channelNamePlaceholder")}
				required
			/>
			<Field label={t("connections.channelSource")} hint={t("connections.channelSourceHelp")}>
				{sources.length === 0 ? (
					<EmptyState compact title={t("connections.noChannelSources")} />
				) : (
					<ChoiceCards
						value={sourceKey}
						onChange={setSourceKey}
						disabled={Boolean(account)}
						options={sources.map((source) => ({
							value: `${source.channelType}:${source.accountId}`,
							title: source.displayName,
							meta: `${source.channelType} · ${source.accountId}`,
						}))}
					/>
				)}
			</Field>
			<Checkbox label={t("connections.enabled")} checked={enabled} onChange={setEnabled} />
		</Dialog>
	);
}
