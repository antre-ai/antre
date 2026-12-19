import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { focusListAfterRemoval } from "../../components/list-focus";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { EmptyState } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatDateTime } from "../../format";
import { useTranslation } from "../../i18n";
import type { ConnectorAccount, ConnectorDataset } from "../../types/connector";
import { showToast } from "../../ui";
import { DatasetDialog } from "./DatasetDialog";
import { PreviewDialog } from "./PreviewDialog";
import { connectorRpc } from "./rpc";

interface DatasetsTabProps {
	accounts: ConnectorAccount[];
	datasets: ConnectorDataset[];
	onChanged: () => Promise<void>;
}

type Translate = ReturnType<typeof useTranslation>["t"];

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
				limit: dataset.config.limit,
			});
		case "gmail":
			return t("datasets.gmailScope", {
				query: dataset.config.query || t("datasets.allMail"),
				limit: dataset.config.maxMessages,
			});
		case "himalaya":
			return t("datasets.himalayaScope", {
				mailboxes: dataset.config.mailboxIds.join(", "),
				limit: dataset.config.maxMessages,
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
			<Badge size="sm">{t("datasets.items", { count: dataset.itemCount })}</Badge>
			{dataset.projections.jsonl ? (
				<Badge size="sm" outline>
					{t("datasets.jsonl")}
				</Badge>
			) : null}
			{dataset.projections.markdown ? (
				<Badge size="sm" outline>
					{t("datasets.markdown")}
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
	return (
		<>
			<div>{[accountName, schedule, scopeText(dataset, t)].join(" · ")}</div>
			<div>{syncs.join(" · ")}</div>
			{dataset.projectionPath ? (
				<div className="font-code">{t("datasets.outputPath", { path: dataset.projectionPath })}</div>
			) : null}
		</>
	);
}

export function DatasetsTab({ accounts, datasets, onChanged }: DatasetsTabProps): VNode {
	const { t } = useTranslation("connectors");
	const [editing, setEditing] = useState<ConnectorDataset | "new" | null>(null);
	const [previewing, setPreviewing] = useState<ConnectorDataset | null>(null);
	const [syncingId, setSyncingId] = useState<string | null>(null);
	const listBox = useRef<HTMLDivElement>(null);

	async function sync(dataset: ConnectorDataset): Promise<void> {
		setSyncingId(dataset.id);
		let synchronized = false;
		try {
			await connectorRpc("connectors.datasets.sync", { id: dataset.id });
			synchronized = true;
			await onChanged();
			showToast(t("datasets.syncComplete"), "success");
		} catch (caught: unknown) {
			showToast(synchronized ? t("refreshFailed") : caught instanceof Error ? caught.message : String(caught), "error");
		} finally {
			setSyncingId(null);
		}
	}

	async function remove(dataset: ConnectorDataset): Promise<void> {
		const confirmed = await confirmAction({
			title: t("datasets.removeConfirm", { name: dataset.name }),
			confirmLabel: t("datasets.remove"),
			tone: "danger",
		});
		if (!confirmed) return;
		let removed = false;
		try {
			await connectorRpc("connectors.datasets.remove", { id: dataset.id });
			removed = true;
			await onChanged();
			focusListAfterRemoval(listBox.current);
			showToast(t("datasets.removed"), "success");
		} catch (caught: unknown) {
			showToast(removed ? t("refreshFailed") : caught instanceof Error ? caught.message : String(caught), "error");
		}
	}

	function row(dataset: ConnectorDataset): VNode {
		const account = accounts.find((candidate) => candidate.id === dataset.accountId);
		const canRun = account?.enabled === true && (account.kind !== "caldav" || account.hasPassword);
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
							disabled={(syncingId !== null && !syncing) || !dataset.enabled || !canRun}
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

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<Button variant="primary" icon="plus" disabled={accounts.length === 0} onClick={() => setEditing("new")}>
					{t("datasets.add")}
				</Button>
				{accounts.length === 0 ? (
					<span className="an-type-small text-ink-muted">{t("datasets.needsAccount")}</span>
				) : null}
			</div>
			<div ref={listBox} tabIndex={-1}>
				{datasets.length === 0 ? (
					<EmptyState icon="archive" title={t("datasets.empty")} />
				) : (
					<List label={t("tabs.datasets")}>{datasets.map(row)}</List>
				)}
			</div>
			{editing ? (
				<DatasetDialog
					key={editing === "new" ? "new" : editing.id}
					accounts={accounts}
					dataset={editing === "new" ? null : editing}
					onClose={() => setEditing(null)}
					onSaved={onChanged}
				/>
			) : null}
			{previewing ? <PreviewDialog dataset={previewing} onClose={() => setPreviewing(null)} /> : null}
		</div>
	);
}
