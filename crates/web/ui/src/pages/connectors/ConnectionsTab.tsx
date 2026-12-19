import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { focusListAfterRemoval } from "../../components/list-focus";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ActionCards, type Choice } from "../../components/ui/ChoiceCards";
import type { IconName } from "../../components/ui/Icon";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDuration } from "../../format";
import { t, useTranslation } from "../../i18n";
import type { ConnectorAccount, ConnectorChannelSource, ConnectorDataset, ConnectorKind } from "../../types/connector";
import { showToast } from "../../ui";
import { accountSummary } from "./account-summary";
import { CalDavConnectionDialog, ChannelConnectionDialog, EmailConnectionDialog } from "./ConnectionDialogs";
import { changeThenReload, connectorRpc } from "./rpc";
import { TestConnectionDialog } from "./TestConnectionDialog";

interface ConnectionsTabProps {
	accounts: ConnectorAccount[];
	datasets: ConnectorDataset[];
	available: ConnectorKind[];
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

function kindLabel(kind: ConnectorKind): string {
	if (kind === "channel_history") return t("connectors:connections.channelHistory");
	return { caldav: "CalDAV", gmail: "Gmail", himalaya: "Himalaya" }[kind];
}

function AccountBadges({ account }: { account: ConnectorAccount }): VNode {
	const { t } = useTranslation("connectors");
	return (
		<>
			<Badge size="sm" dot tone={account.enabled ? "ok" : "neutral"}>
				{account.enabled ? t("status.connectionEnabled") : t("status.connectionDisabled")}
			</Badge>
			<Badge size="sm">{kindLabel(account.kind)}</Badge>
			{account.managed ? <Badge size="sm">{t("connections.managed")}</Badge> : null}
			{account.kind === "caldav" && !account.hasPassword ? (
				<Badge size="sm" tone="warn">
					{t("connections.passwordMissing")}
				</Badge>
			) : null}
			{account.kind === "caldav" && account.allowInsecureHttp ? (
				<Badge size="sm" tone="warn">
					{t("connections.httpAllowed")}
				</Badge>
			) : null}
			{account.kind === "caldav" && account.allowPrivateNetwork ? (
				<Badge size="sm" tone="warn">
					{t("connections.privateAllowed")}
				</Badge>
			) : null}
		</>
	);
}

interface AccountDetailProps {
	account: ConnectorAccount;
	channelSources: ConnectorChannelSource[];
}

function AccountDetail({ account, channelSources }: AccountDetailProps): VNode {
	const { t } = useTranslation("connectors");
	if (account.kind !== "caldav") return <>{accountSummary(account, channelSources)}</>;
	const facts = [
		account.username,
		account.hasPassword ? t("connections.passwordConfigured") : "",
		t("connections.timeoutAfter", { duration: formatDuration(account.timeoutSeconds * 1000) }),
	];
	return (
		<>
			<div>{safeServerUrl(account.serverUrl) ?? t("common:errors.invalidServerUrl")}</div>
			<div>{facts.filter(Boolean).join(" · ")}</div>
		</>
	);
}

/** Why the connection cannot be tested for now. */
function testBlocker(account: ConnectorAccount): string | undefined {
	if (!account.enabled) return t("connectors:connections.testDisabled");
	return account.kind === "caldav" && !account.hasPassword ? t("connectors:connections.testNoPassword") : undefined;
}

const KIND_ICONS: Record<ConnectorKind, IconName> = {
	caldav: "calendar",
	channel_history: "chat",
	gmail: "mail",
	himalaya: "mail",
};

interface ConnectionRowProps {
	account: ConnectorAccount;
	channelSources: ConnectorChannelSource[];
	onTest: () => void;
	onEdit: () => void;
	onRemove: () => void;
}

function ConnectionRow({ account, channelSources, onTest, onEdit, onRemove }: ConnectionRowProps): VNode {
	const { t } = useTranslation("connectors");
	return (
		<ListRow
			leading={KIND_ICONS[account.kind]}
			title={<h3>{account.name}</h3>}
			badges={<AccountBadges account={account} />}
			meta={<AccountDetail account={account} channelSources={channelSources} />}
			actions={
				<>
					<Button size="sm" disabledReason={testBlocker(account)} onClick={onTest}>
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
	datasets,
	available,
	channelSources,
	onChanged,
}: ConnectionsTabProps): VNode {
	const { t } = useTranslation("connectors");
	const [editing, setEditing] = useState<ConnectorAccount | ConnectorKind | null>(null);
	const [testing, setTesting] = useState<ConnectorAccount | null>(null);
	const listBox = useRef<HTMLDivElement>(null);

	function source(kind: ConnectorKind, title: string, hint: string): Choice<ConnectorKind> {
		const blocker = available.includes(kind)
			? kind === "channel_history" && channelSources.length === 0
				? t("connections.noChannelSources")
				: undefined
			: t("connections.unavailable");
		return { value: kind, title, icon: KIND_ICONS[kind], meta: hint, disabledReason: blocker };
	}

	async function remove(account: ConnectorAccount): Promise<void> {
		const count = datasets.filter((dataset) => dataset.accountId === account.id).length;
		const confirmed = await confirmAction({
			title: t("connections.removeConfirm", { name: account.name }),
			text: count > 0 ? t("connections.removeDatasetsText", { count }) : t("connections.removeConfirmText"),
			confirmLabel: t("connections.removeConnection"),
			tone: "danger",
		});
		if (!confirmed) return;
		const refused = await changeThenReload(
			() => connectorRpc("connectors.accounts.remove", { id: account.id }),
			onChanged,
			t("connections.removed"),
		);
		if (refused) showToast(refused, "error");
		else focusListAfterRemoval(listBox.current);
	}

	return (
		<div className="flex flex-col gap-6">
			<div ref={listBox} tabIndex={-1}>
				{accounts.length === 0 ? (
					<EmptyState icon="plug" title={t("connections.empty")}>
						{t("connections.emptyHint")}
					</EmptyState>
				) : (
					<List label={t("tabs.connections")}>
						{accounts.map((account) => (
							<ConnectionRow
								key={account.id}
								account={account}
								channelSources={channelSources}
								onTest={() => setTesting(account)}
								onEdit={() => setEditing(account)}
								onRemove={() => void remove(account)}
							/>
						))}
					</List>
				)}
			</div>
			<Section title={t("connections.addHeading")}>
				<ActionCards
					label={t("connections.addHeading")}
					onSelect={setEditing}
					options={[
						source("caldav", t("connections.calendar"), t("connections.calendarHint")),
						source("channel_history", t("connections.channelHistory"), t("connections.channelHistoryHint")),
						source("gmail", "Gmail", t("connections.gmailHint")),
						source("himalaya", t("connections.himalaya"), t("connections.himalayaHint")),
					]}
				/>
			</Section>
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
