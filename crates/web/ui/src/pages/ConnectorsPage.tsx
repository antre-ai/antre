import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { useTranslation } from "../i18n";
import { settingsPath } from "../routes";
import type {
	ConnectorAccount,
	ConnectorChannelSource,
	ConnectorDataset,
	ConnectorDescriptor,
} from "../types/connector";
import { ActivityTab } from "./connectors/ActivityTab";
import { ConnectionsTab } from "./connectors/ConnectionsTab";
import { DatasetsTab } from "./connectors/DatasetsTab";
import { connectorRpc, errorText } from "./connectors/rpc";

type ConnectorsTab = "connections" | "datasets" | "activity";

const VALID_TABS = new Set<ConnectorsTab>(["connections", "datasets", "activity"]);
const TABS_ID = "connectors";

let connectorsContainer: HTMLElement | null = null;

interface ConnectorsPageProps {
	initialTab: ConnectorsTab;
}

function parseTab(subPath?: string | null): ConnectorsTab {
	return VALID_TABS.has(subPath as ConnectorsTab) ? (subPath as ConnectorsTab) : "connections";
}

function ConnectorsPage({ initialTab }: ConnectorsPageProps): VNode {
	const { t } = useTranslation("connectors");
	const [activeTab, setActiveTab] = useState<ConnectorsTab>(initialTab);
	const [available, setAvailable] = useState<ConnectorDescriptor[]>([]);
	const [accounts, setAccounts] = useState<ConnectorAccount[]>([]);
	const [channelSources, setChannelSources] = useState<ConnectorChannelSource[]>([]);
	const [datasets, setDatasets] = useState<ConnectorDataset[]>([]);
	const [loading, setLoading] = useState(true);
	const [loaded, setLoaded] = useState(false);
	const [refreshes, setRefreshes] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const loadRevision = useRef(0);

	async function load(propagate = false): Promise<void> {
		const revision = loadRevision.current + 1;
		loadRevision.current = revision;
		setLoading(true);
		try {
			const [availablePayload, accountsPayload, datasetsPayload, channelSourcesPayload] = await Promise.all([
				connectorRpc("connectors.available", {}),
				connectorRpc("connectors.accounts.list", {}),
				connectorRpc("connectors.datasets.list", {}),
				connectorRpc("connectors.channel_sources.list", {}),
			]);
			if (loadRevision.current === revision) {
				setAvailable(availablePayload.connectors);
				setAccounts(accountsPayload.accounts);
				setDatasets(datasetsPayload.datasets);
				setChannelSources(channelSourcesPayload.sources);
				setLoaded(true);
				setError(null);
			}
		} catch (caught: unknown) {
			if (loadRevision.current === revision) setError(errorText(caught));
			if (propagate) throw caught;
		} finally {
			if (loadRevision.current === revision) setLoading(false);
		}
	}

	async function refreshAfterMutation(): Promise<void> {
		await load(true);
	}

	function refresh(): void {
		setRefreshes((count) => count + 1);
		void load();
	}

	useEffect(() => {
		void load();
	}, []);

	function selectTab(next: ConnectorsTab): void {
		setActiveTab(next);
		history.replaceState(null, "", settingsPath(`connectors/${next}`));
	}

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("title")}
					subtitle={t("subtitle")}
					actions={
						<Button icon="refresh" busy={loading} onClick={refresh}>
							{t("refresh")}
						</Button>
					}
				/>
				<TabBar<ConnectorsTab>
					idBase={TABS_ID}
					label={t("title")}
					tabs={[
						{ id: "connections", label: t("tabs.connections"), count: loaded ? accounts.length : undefined },
						{ id: "datasets", label: t("tabs.datasets"), count: loaded ? datasets.length : undefined },
						{ id: "activity", label: t("tabs.activity") },
					]}
					active={activeTab}
					onChange={selectTab}
				/>
				{error ? (
					<Notice
						tone="error"
						title={t("loadFailed")}
						actions={
							<Button size="sm" busy={loading} onClick={refresh}>
								{t("common:actions.retry")}
							</Button>
						}
					>
						{error}
					</Notice>
				) : null}
				<TabPanel idBase={TABS_ID} tab={activeTab}>
					{loaded ? (
						activeTab === "connections" ? (
							<ConnectionsTab
								accounts={accounts}
								datasets={datasets}
								available={available.map((connector) => connector.kind)}
								channelSources={channelSources}
								onChanged={refreshAfterMutation}
							/>
						) : activeTab === "datasets" ? (
							<DatasetsTab
								accounts={accounts}
								datasets={datasets}
								channelSources={channelSources}
								onChanged={refreshAfterMutation}
								onOpenConnections={() => selectTab("connections")}
							/>
						) : (
							<ActivityTab datasets={datasets} refreshes={refreshes} />
						)
					) : error ? null : (
						<Loading block label={t("loading")} />
					)}
				</TabPanel>
			</Page>
		</div>
	);
}

export function initConnectors(container: HTMLElement, subPath?: string | null): void {
	connectorsContainer = container;
	render(<ConnectorsPage initialTab={parseTab(subPath)} />, container);
}

export function teardownConnectors(): void {
	if (connectorsContainer) render(null, connectorsContainer);
	connectorsContainer = null;
}
