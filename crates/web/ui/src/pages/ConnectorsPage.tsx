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
import { connectorRpc } from "./connectors/rpc";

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
				setError(null);
			}
		} catch (caught: unknown) {
			if (loadRevision.current === revision) setError(caught instanceof Error ? caught.message : String(caught));
			if (propagate) throw caught;
		} finally {
			if (loadRevision.current === revision) setLoading(false);
		}
	}

	async function refreshAfterMutation(): Promise<void> {
		await load(true);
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
						<Button icon="refresh" busy={loading} onClick={() => void load()}>
							{t("refresh")}
						</Button>
					}
				/>
				<TabBar<ConnectorsTab>
					idBase={TABS_ID}
					label={t("title")}
					tabs={[
						{ id: "connections", label: t("tabs.connections"), count: accounts.length },
						{ id: "datasets", label: t("tabs.datasets"), count: datasets.length },
						{ id: "activity", label: t("tabs.activity") },
					]}
					active={activeTab}
					onChange={selectTab}
				/>
				{loading && accounts.length === 0 && datasets.length === 0 ? <Loading label={t("loading")} /> : null}
				{error ? <Notice tone="error">{error}</Notice> : null}
				<TabPanel idBase={TABS_ID} tab={activeTab}>
					{activeTab === "connections" ? (
						<ConnectionsTab
							accounts={accounts}
							caldavAvailable={available.some((connector) => connector.kind === "caldav")}
							channelHistoryAvailable={available.some((connector) => connector.kind === "channel_history")}
							gmailAvailable={available.some((connector) => connector.kind === "gmail")}
							himalayaAvailable={available.some((connector) => connector.kind === "himalaya")}
							channelSources={channelSources}
							onChanged={refreshAfterMutation}
						/>
					) : null}
					{activeTab === "datasets" ? (
						<DatasetsTab accounts={accounts} datasets={datasets} onChanged={refreshAfterMutation} />
					) : null}
					{activeTab === "activity" ? <ActivityTab datasets={datasets} /> : null}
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
