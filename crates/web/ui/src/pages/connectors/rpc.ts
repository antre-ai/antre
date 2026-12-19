import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type {
	AvailableConnectorsResponse,
	ChannelType,
	ConnectorAccount,
	ConnectorAccountsResponse,
	ConnectorAccountTestResponse,
	ConnectorChannelSourcesResponse,
	ConnectorDataset,
	ConnectorDatasetCompileResponse,
	ConnectorDatasetConfig,
	ConnectorDatasetsResponse,
	ConnectorItemsResponse,
	ConnectorProjections,
	ConnectorRemovedResponse,
	ConnectorRun,
	ConnectorRunsResponse,
	HimalayaBackend,
	JsonValue,
} from "../../types/connector";
import { showToast } from "../../ui";

export interface ConnectorRpcParams {
	"connectors.available": Record<string, never>;
	"connectors.accounts.list": Record<string, never>;
	"connectors.accounts.add":
		| {
				kind: "caldav";
				name: string;
				serverUrl: string;
				username: string;
				password: string;
				timeoutSeconds: number;
				allowInsecureHttp: boolean;
				allowPrivateNetwork: boolean;
				enabled: boolean;
		  }
		| {
				kind: "channel_history";
				name: string;
				channelType: ChannelType;
				channelAccountId: string;
				enabled: boolean;
		  }
		| { kind: "gmail"; name: string; enabled: boolean }
		| {
				kind: "himalaya";
				name: string;
				himalayaAccountName: string;
				himalayaBackend: HimalayaBackend;
				enabled: boolean;
		  };
	"connectors.accounts.update":
		| {
				id: string;
				name: string;
				serverUrl: string;
				username: string;
				password?: string;
				timeoutSeconds: number;
				allowInsecureHttp: boolean;
				allowPrivateNetwork: boolean;
				enabled: boolean;
		  }
		| { id: string; name: string; enabled: boolean };
	"connectors.accounts.remove": { id: string };
	"connectors.accounts.test": { id: string };
	"connectors.channel_sources.list": Record<string, never>;
	"connectors.datasets.list": Record<string, never>;
	"connectors.datasets.compile": {
		accountId: string;
		datasetId?: string;
		instruction: string;
		overrides?: JsonValue;
	};
	"connectors.datasets.add": {
		accountId: string;
		instruction: string;
		name: string;
		config: ConnectorDatasetConfig;
		scheduleMinutes?: number | null;
		projections: ConnectorProjections;
		enabled: boolean;
	};
	"connectors.datasets.update": {
		id: string;
		instruction: string;
		name: string;
		config: ConnectorDatasetConfig;
		scheduleMinutes?: number | null;
		projections: ConnectorProjections;
		enabled: boolean;
	};
	"connectors.datasets.remove": { id: string };
	"connectors.datasets.sync": { id: string };
	"connectors.runs.list": { datasetId: string; limit: number };
	"connectors.items.query": {
		datasetId: string;
		limit: number;
		offset: number;
		includeDeleted: boolean;
		text?: string;
	};
}

/** What each method answers. */
interface ConnectorRpcResults {
	"connectors.available": AvailableConnectorsResponse;
	"connectors.accounts.list": ConnectorAccountsResponse;
	"connectors.accounts.add": ConnectorAccount;
	"connectors.accounts.update": ConnectorAccount;
	"connectors.accounts.remove": ConnectorRemovedResponse;
	"connectors.accounts.test": ConnectorAccountTestResponse;
	"connectors.channel_sources.list": ConnectorChannelSourcesResponse;
	"connectors.datasets.list": ConnectorDatasetsResponse;
	"connectors.datasets.compile": ConnectorDatasetCompileResponse;
	"connectors.datasets.add": ConnectorDataset;
	"connectors.datasets.update": ConnectorDataset;
	"connectors.datasets.remove": ConnectorRemovedResponse;
	"connectors.datasets.sync": ConnectorRun;
	"connectors.runs.list": ConnectorRunsResponse;
	"connectors.items.query": ConnectorItemsResponse;
}

export type ConnectorRpcMethod = keyof ConnectorRpcParams;

const CONNECTOR_RPC_TIMEOUT_MS: Partial<Record<ConnectorRpcMethod, number>> = {
	"connectors.accounts.test": 5 * 60_000,
	"connectors.datasets.compile": 90_000,
	"connectors.datasets.sync": 5 * 60_000,
};

export async function connectorRpc<M extends ConnectorRpcMethod>(
	method: M,
	params: ConnectorRpcParams[M],
): Promise<ConnectorRpcResults[M]> {
	const response = await sendRpc<ConnectorRpcResults[M]>(method, params, {
		timeoutMs: CONNECTOR_RPC_TIMEOUT_MS[method],
	});
	if (response.ok && response.payload !== undefined) return response.payload;
	throw new Error(
		response.error?.serverMessage || response.error?.message || t("connectors:requestFailed", { method }),
	);
}

export function errorText(caught: unknown): string {
	return caught instanceof Error ? caught.message : String(caught);
}

/**
 * Makes a change, then reads the lists again. Gives why the change was refused. One that went through
 * stays so when the lists cannot be read again: making it twice would add a copy.
 */
export async function changeThenReload(
	change: () => Promise<unknown>,
	reload: () => Promise<void>,
	done: string,
): Promise<string | null> {
	try {
		await change();
	} catch (caught: unknown) {
		return errorText(caught);
	}
	try {
		await reload();
		showToast(done, "success");
	} catch {
		showToast(t("connectors:refreshFailed"), "error");
	}
	return null;
}
