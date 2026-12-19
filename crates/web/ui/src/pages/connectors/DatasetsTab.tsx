import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { focusListAfterRemoval } from "../../components/list-focus";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { PathText } from "../../components/ui/PathText";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDateTime, formatNumber } from "../../format";
import { t, useTranslation } from "../../i18n";
import type { ConnectorAccount, ConnectorChannelSource, ConnectorDataset } from "../../types/connector";
import { showToast } from "../../ui";
import { DatasetDialog } from "./DatasetDialog";
import { PreviewDialog } from "./PreviewDialog";
import { changeThenReload, connectorRpc } from "./rpc";

interface DatasetsTabProps {
	accounts: ConnectorAccount[];
	datasets: ConnectorDataset[];
	channelSources: ConnectorChannelSource[];
	onChanged: () => Promise<void>;
	onOpenConnections: () => void;
}

type Translate = ReturnType<typeof useTranslation>["t"];

/** The count picks the singular or the plural, the total is what is read. */
function itemCount(dataset: ConnectorDataset): { count: number; total: string } {
	return { count: dataset.itemCount, total: formatNumber(dataset.itemCount) };
}

/** What the dataset keeps of its connection. */
function scopeText(dataset: ConnectorDataset, t: Translate): string {
	switch (dataset.kind) {
		case "caldav":
			return dataset.config.selection.mode === "all"
				? t("datasets.all")
				: t("datasets.selected", { count: dataset.config.selection.calendarHrefs.length });
		case "channel_history":
			return t("datasets.channelScope", {
				channelId: dataset.config.channelId,
				threadId: dataset.config.threadId,
				limit: formatNumber(dataset.config.limit),
			});
		case "gmail":
			return dataset.config.query
				? t("datasets.gmailScope", { query: dataset.config.query, limit: formatNumber(dataset.config.maxMessages) })
				: t("datasets.allMailScope", { limit: formatNumber(dataset.config.maxMessages) });
		case "himalaya":
			return t("datasets.himalayaScope", {
				mailboxes: dataset.config.mailboxIds.join(", "),
				limit: formatNumber(dataset.config.maxMessages),
			});
	}
}

function DatasetBadges({ dataset }: { dataset: ConnectorDataset }): VNode {
	const { t } = useTranslation("connectors");
	return (
		<>
			<Badge size="sm" dot tone={dataset.enabled ? "ok" : "neutral"}>
				{dataset.enabled ? t("status.enabled") : t("status.disabled")}
			</Badge>
			{dataset.needsSync ? (
				<Badge size="sm" tone="warn">
					{t("datasets.needsSync")}
				</Badge>
			) : null}
		</>
	);
}

function DatasetDetail({ dataset, accountName }: { dataset: ConnectorDataset; accountName: string }): VNode {
	const { t } = useTranslation("connectors");
	const schedule = dataset.scheduleMinutes
		? t("datasets.everyMinutes", { count: dataset.scheduleMinutes })
		: t("datasets.manual");
	const syncs = [
		t("datasets.lastSync", { time: dataset.lastSyncAt ? formatDateTime(dataset.lastSyncAt) : t("datasets.never") }),
		dataset.nextSyncAt ? t("datasets.nextSync", { time: formatDateTime(dataset.nextSyncAt) }) : null,
	].filter(Boolean);
	const files = [
		dataset.projections.jsonl ? t("datasets.jsonl") : null,
		dataset.projections.markdown ? t("datasets.markdown") : null,
	].filter(Boolean);
	return (
		<>
			<div>{[accountName, scopeText(dataset, t)].join(" · ")}</div>
			<div>{[t("datasets.items", itemCount(dataset)), schedule].join(" · ")}</div>
			<div>{syncs.join(" · ")}</div>
			{files.length > 0 ? (
				<div>
					{t("datasets.outputPath")} {files.join(", ")}
					{dataset.projectionPath ? (
						<>
							{" · "}
							<PathText path={dataset.projectionPath} />
						</>
					) : null}
				</div>
			) : null}
		</>
	);
}

/** Why the dataset cannot be synced for now. */
function syncBlocker(
	dataset: ConnectorDataset,
	account: ConnectorAccount | undefined,
	syncingId: string | null,
): string | undefined {
	if (!dataset.enabled) return t("connectors:datasets.runDisabled");
	if (!account?.enabled) return t("connectors:datasets.runConnectionDisabled");
	if (account.kind === "caldav" && !account.hasPassword) return t("connectors:datasets.runNoPassword");
	return syncingId !== null && syncingId !== dataset.id ? t("connectors:datasets.runBusy") : undefined;
}

export function DatasetsTab({
	accounts,
	datasets,
	channelSources,
	onChanged,
	onOpenConnections,
}: DatasetsTabProps): VNode {
	const { t } = useTranslation("connectors");
	const [editing, setEditing] = useState<ConnectorDataset | "new" | null>(null);
	const [previewing, setPreviewing] = useState<ConnectorDataset | null>(null);
	const [syncingId, setSyncingId] = useState<string | null>(null);
	const listBox = useRef<HTMLDivElement>(null);

	async function sync(dataset: ConnectorDataset): Promise<void> {
		setSyncingId(dataset.id);
		const refused = await changeThenReload(
			() => connectorRpc("connectors.datasets.sync", { id: dataset.id }),
			onChanged,
			t("datasets.syncComplete"),
		);
		if (refused) showToast(refused, "error");
		setSyncingId(null);
	}

	async function remove(dataset: ConnectorDataset): Promise<void> {
		const confirmed = await confirmAction({
			title: t("datasets.removeConfirm", { name: dataset.name }),
			text: t("datasets.removeConfirmText", itemCount(dataset)),
			confirmLabel: t("datasets.removeDataset"),
			tone: "danger",
		});
		if (!confirmed) return;
		const refused = await changeThenReload(
			() => connectorRpc("connectors.datasets.remove", { id: dataset.id }),
			onChanged,
			t("datasets.removed"),
		);
		if (refused) showToast(refused, "error");
		else focusListAfterRemoval(listBox.current);
	}

	function row(dataset: ConnectorDataset): VNode {
		const account = accounts.find((candidate) => candidate.id === dataset.accountId);
		const syncing = syncingId === dataset.id;
		return (
			<ListRow
				key={dataset.id}
				title={<h3>{dataset.name}</h3>}
				badges={<DatasetBadges dataset={dataset} />}
				meta={<DatasetDetail dataset={dataset} accountName={account?.name || dataset.accountId} />}
				error={dataset.lastError}
				actions={
					<>
						<Button
							size="sm"
							busy={syncing}
							disabledReason={syncBlocker(dataset, account, syncingId)}
							onClick={() => void sync(dataset)}
						>
							{syncing ? t("datasets.running") : t("datasets.runNow")}
						</Button>
						<Button size="sm" onClick={() => setPreviewing(dataset)}>
							{t("datasets.preview")}
						</Button>
						<IconButton icon="edit" label={t("datasets.edit")} onClick={() => setEditing(dataset)} />
						<IconButton icon="trash" tone="danger" label={t("datasets.remove")} onClick={() => void remove(dataset)} />
					</>
				}
			/>
		);
	}

	const addButton = (
		<Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
			{t("datasets.add")}
		</Button>
	);

	return (
		<div className="flex flex-col gap-4">
			{datasets.length > 0 && accounts.length > 0 ? <Actions>{addButton}</Actions> : null}
			<div ref={listBox} tabIndex={-1}>
				{datasets.length === 0 ? (
					<EmptyState
						icon="archive"
						title={t("datasets.empty")}
						action={
							accounts.length > 0 ? (
								addButton
							) : (
								<Button onClick={onOpenConnections}>{t("datasets.goToConnections")}</Button>
							)
						}
					>
						{t("datasets.emptyHint")} {accounts.length > 0 ? null : t("datasets.needsAccount")}
					</EmptyState>
				) : (
					<List label={t("tabs.datasets")}>{datasets.map(row)}</List>
				)}
			</div>
			{editing ? (
				<DatasetDialog
					key={editing === "new" ? "new" : editing.id}
					accounts={accounts}
					channelSources={channelSources}
					dataset={editing === "new" ? null : editing}
					onClose={() => setEditing(null)}
					onSaved={onChanged}
				/>
			) : null}
			{previewing ? <PreviewDialog dataset={previewing} onClose={() => setPreviewing(null)} /> : null}
		</div>
	);
}
