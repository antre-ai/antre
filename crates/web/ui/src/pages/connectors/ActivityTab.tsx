import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatDateTime } from "../../format";
import { useTranslation } from "../../i18n";
import type { ConnectorDataset, ConnectorRun, ConnectorRunStatus } from "../../types/connector";
import { connectorRpc } from "./rpc";

const ACTIVITY_LIMIT = 30;
const POLL_INTERVAL_MS = 20_000;

interface ActivityTabProps {
	datasets: ConnectorDataset[];
}

const STATUS_TONES: Record<ConnectorRunStatus, Tone> = { running: "info", succeeded: "ok", failed: "error" };

export function ActivityTab({ datasets }: ActivityTabProps): VNode {
	const { t } = useTranslation("connectors");
	const [selectedId, setSelectedId] = useState(datasets[0]?.id ?? "");
	const [runs, setRuns] = useState<ConnectorRun[]>([]);
	const [loading, setLoading] = useState(Boolean(selectedId));
	const [error, setError] = useState<string | null>(null);
	const [refreshVersion, setRefreshVersion] = useState(0);

	useEffect(() => {
		if (selectedId && datasets.some((dataset) => dataset.id === selectedId)) return;
		setSelectedId(datasets[0]?.id ?? "");
	}, [datasets, selectedId]);

	useEffect(() => {
		if (!selectedId) {
			setRuns([]);
			setLoading(false);
			setError(null);
			return;
		}
		let active = true;
		async function load(showLoading: boolean): Promise<void> {
			if (showLoading) setLoading(true);
			try {
				const payload = await connectorRpc("connectors.runs.list", { datasetId: selectedId, limit: ACTIVITY_LIMIT });
				if (!active) return;
				setRuns(payload.runs);
				setError(null);
			} catch (caught: unknown) {
				if (active) setError(caught instanceof Error ? caught.message : String(caught));
			} finally {
				if (active) setLoading(false);
			}
		}
		void load(true);
		const interval = window.setInterval(() => void load(false), POLL_INTERVAL_MS);
		return () => {
			active = false;
			window.clearInterval(interval);
		};
	}, [selectedId, refreshVersion]);

	if (datasets.length === 0) return <EmptyState title={t("activity.emptyDatasets")} />;

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-end gap-3">
				<SelectField
					id="connector-activity-dataset"
					label={t("activity.dataset")}
					value={selectedId}
					onChange={setSelectedId}
					className="min-w-0 flex-1 sm:max-w-sm"
					options={datasets.map((dataset) => ({ value: dataset.id, label: dataset.name }))}
				/>
				<Button busy={loading} onClick={() => setRefreshVersion((value) => value + 1)}>
					{t("activity.refresh")}
				</Button>
			</div>
			{loading ? <Loading label={t("activity.loading")} /> : null}
			{error ? <Notice tone="error">{error}</Notice> : null}
			{!(loading || error) && runs.length === 0 ? <EmptyState title={t("activity.emptyRuns")} /> : null}
			{runs.length > 0 ? (
				<List label={t("tabs.activity")}>
					{runs.map((run) => (
						<ListRow
							key={run.id}
							title={<span>{t("activity.started", { time: formatDateTime(run.startedAt) })}</span>}
							badges={
								<Badge size="sm" dot tone={STATUS_TONES[run.status]}>
									{t(`status.${run.status}`)}
								</Badge>
							}
							meta={
								<>
									{run.finishedAt ? (
										<div>{t("activity.finished", { time: formatDateTime(run.finishedAt) })}</div>
									) : null}
									<div>
										{t("activity.counts", { upserted: run.upserted, deleted: run.deleted, active: run.active })}
									</div>
									<div className="font-code">{run.id}</div>
								</>
							}
							error={run.error}
						/>
					))}
				</List>
			) : null}
		</div>
	);
}
