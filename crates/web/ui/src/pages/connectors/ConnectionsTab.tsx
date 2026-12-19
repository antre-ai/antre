import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { focusListAfterRemoval } from "../../components/list-focus";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDuration } from "../../format";
import { useTranslation } from "../../i18n";
import type { ConnectorAccount, ConnectorChannelSource, ConnectorKind } from "../../types/connector";
import { showToast } from "../../ui";
import { CalDavConnectionDialog, ChannelConnectionDialog, EmailConnectionDialog } from "./ConnectionDialogs";
import { connectorRpc } from "./rpc";
import { TestConnectionDialog } from "./TestConnectionDialog";

interface ConnectionsTabProps {
	accounts: ConnectorAccount[];
	caldavAvailable: boolean;
	channelHistoryAvailable: boolean;
	gmailAvailable: boolean;
	himalayaAvailable: boolean;
	channelSources: ConnectorChannelSource[];
	onChanged: () => Promise<void>;
}

/** The address without what could be a secret in it; nothing when it cannot be read. */
function safeServerUrl(value: string): string | null {
	try {
		const url = new URL(value);
		url.username = "";
		url.password = "";
		url.search = "";
		url.hash = "";
		return url.toString();
	} catch {
		return null;
	}
}

function AccountBadges({ account }: { account: ConnectorAccount }): VNode {
	const { t } = useTranslation("connectors");
	return (
		<>
			<Badge size="sm" dot tone={account.enabled ? "ok" : "neutral"}>
				{account.enabled ? t("status.enabled") : t("status.disabled")}
			</Badge>
			{account.managed ? <Badge size="sm">{t("connections.managed")}</Badge> : null}
			{account.kind === "caldav" ? (
				<Badge size="sm" tone={account.hasPassword ? "neutral" : "warn"}>
					{account.hasPassword ? t("connections.passwordConfigured") : t("connections.passwordMissing")}
				</Badge>
			) : account.kind === "channel_history" ? (
				<Badge size="sm">{t("connections.channelHistory")}</Badge>
			) : (
				<Badge size="sm">{account.kind === "gmail" ? "Gmail" : "Himalaya"}</Badge>
			)}
			{account.kind === "caldav" && account.allowInsecureHttp ? (
				<Badge size="sm" tone="warn">
					{t("connections.allowHttp")}
				</Badge>
			) : null}
			{account.kind === "caldav" && account.allowPrivateNetwork ? (
				<Badge size="sm" tone="warn">
					{t("connections.allowPrivate")}
				</Badge>
			) : null}
		</>
	);
}

function AccountDetail({ account }: { account: ConnectorAccount }): VNode {
	const { t } = useTranslation("connectors");
	if (account.kind === "caldav") {
		return (
			<>
				<div>{safeServerUrl(account.serverUrl) ?? t("common:errors.invalidServerUrl")}</div>
				<div>
					{account.username} · {formatDuration(account.timeoutSeconds * 1000)}
				</div>
			</>
		);
	}
	if (account.kind === "channel_history") {
		return (
			<>
				{account.channelType} · {account.channelAccountId}
			</>
		);
	}
	if (account.kind === "gmail") return <>{t("connections.googleWorkspaceCredentials")}</>;
	return (
		<>
			{account.himalayaBackend} · {account.himalayaAccountName}
		</>
	);
}

interface ConnectionRowProps {
	account: ConnectorAccount;
	onTest: () => void;
	onEdit: () => void;
	onRemove: () => void;
}

function ConnectionRow({ account, onTest, onEdit, onRemove }: ConnectionRowProps): VNode {
	const { t } = useTranslation("connectors");
	return (
		<ListRow
			title={<h3>{account.name}</h3>}
			badges={<AccountBadges account={account} />}
			meta={<AccountDetail account={account} />}
			actions={
				<>
					<Button
						size="sm"
						disabled={!(account.enabled && (account.kind !== "caldav" || account.hasPassword))}
						onClick={onTest}
					>
						{t("connections.test")}
					</Button>
					<IconButton icon="edit" label={t("connections.edit")} onClick={onEdit} />
					<IconButton
						icon="trash"
						tone="danger"
						label={t("connections.remove")}
						disabledReason={account.managed ? t("connections.managedRemove") : undefined}
						onClick={onRemove}
					/>
				</>
			}
		/>
	);
}

interface ConnectionDialogProps {
	/** The connection to change, or the kind of the one to add. */
	editing: ConnectorAccount | ConnectorKind;
	channelSources: ConnectorChannelSource[];
	onClose: () => void;
	onSaved: () => Promise<void>;
}

function ConnectionDialog({ editing, channelSources, ...dialog }: ConnectionDialogProps): VNode {
	const account = typeof editing === "string" ? null : editing;
	const kind = typeof editing === "string" ? editing : editing.kind;
	switch (kind) {
		case "caldav":
			return <CalDavConnectionDialog {...dialog} account={account?.kind === "caldav" ? account : null} />;
		case "channel_history":
			return (
				<ChannelConnectionDialog
					{...dialog}
					account={account?.kind === "channel_history" ? account : null}
					sources={channelSources}
				/>
			);
		default:
			return (
				<EmailConnectionDialog
					{...dialog}
					kind={kind}
					account={account?.kind === "gmail" || account?.kind === "himalaya" ? account : null}
				/>
			);
	}
}

export function ConnectionsTab({
	accounts,
	caldavAvailable,
	channelHistoryAvailable,
	gmailAvailable,
	himalayaAvailable,
	channelSources,
	onChanged,
}: ConnectionsTabProps): VNode {
	const { t } = useTranslation("connectors");
	const [editing, setEditing] = useState<ConnectorAccount | ConnectorKind | null>(null);
	const [testing, setTesting] = useState<ConnectorAccount | null>(null);
	const listBox = useRef<HTMLDivElement>(null);

	async function remove(account: ConnectorAccount): Promise<void> {
		const confirmed = await confirmAction({
			title: t("connections.removeConfirm", { name: account.name }),
			text: t("connections.removeConfirmText"),
			confirmLabel: t("connections.remove"),
			tone: "danger",
		});
		if (!confirmed) return;
		let removed = false;
		try {
			await connectorRpc("connectors.accounts.remove", { id: account.id });
			removed = true;
			await onChanged();
			focusListAfterRemoval(listBox.current);
			showToast(t("connections.removed"), "success");
		} catch (caught: unknown) {
			showToast(removed ? t("refreshFailed") : caught instanceof Error ? caught.message : String(caught), "error");
		}
	}

	return (
		<div className="flex flex-col gap-4">
			<Actions>
				<Button icon="plus" disabled={!caldavAvailable} onClick={() => setEditing("caldav")}>
					{t("connections.add")}
				</Button>
				<Button
					icon="plus"
					disabled={!channelHistoryAvailable || channelSources.length === 0}
					onClick={() => setEditing("channel_history")}
				>
					{t("connections.addChannel")}
				</Button>
				<Button icon="plus" disabled={!gmailAvailable} onClick={() => setEditing("gmail")}>
					{t("connections.addGmail")}
				</Button>
				<Button icon="plus" disabled={!himalayaAvailable} onClick={() => setEditing("himalaya")}>
					{t("connections.addHimalaya")}
				</Button>
			</Actions>
			{caldavAvailable ? null : <Notice tone="error">{t("connections.unavailable")}</Notice>}
			{channelHistoryAvailable && channelSources.length === 0 ? (
				<Notice tone="warn">{t("connections.noChannelSources")}</Notice>
			) : null}
			<div ref={listBox} tabIndex={-1}>
				{accounts.length === 0 ? (
					<EmptyState icon="plug" title={t("connections.empty")} />
				) : (
					<List label={t("tabs.connections")}>
						{accounts.map((account) => (
							<ConnectionRow
								key={account.id}
								account={account}
								onTest={() => setTesting(account)}
								onEdit={() => setEditing(account)}
								onRemove={() => void remove(account)}
							/>
						))}
					</List>
				)}
			</div>
			{editing ? (
				<ConnectionDialog
					editing={editing}
					channelSources={channelSources}
					onClose={() => setEditing(null)}
					onSaved={onChanged}
				/>
			) : null}
			{testing ? <TestConnectionDialog account={testing} onClose={() => setTesting(null)} /> : null}
		</div>
	);
}
