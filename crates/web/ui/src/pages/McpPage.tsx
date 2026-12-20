import { useSignal } from "@preact/signals";
import { render, type VNode } from "preact";
import { useEffect } from "preact/hooks";
import { FlowSteps } from "../components/FlowSteps";
import { RemovalNotices } from "../components/RemovalNotices";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Disclosure } from "../components/ui/Disclosure";
import { RetryNotice } from "../components/ui/Failures";
import { TextField } from "../components/ui/Input";
import { List } from "../components/ui/List";
import { Page, Section } from "../components/ui/Page";
import { SaveButton } from "../components/ui/SaveButton";
import { EmptyState, Loading } from "../components/ui/States";
import { onEvent } from "../events";
import { t } from "../i18n";
import { AddServerDialog, FeaturedSection } from "./mcp/AddServers";
import { ServerRow } from "./mcp/ServerRow";
import {
	configDirty,
	configError,
	configLoading,
	configSaving,
	type McpServer,
	partialRemovals,
	refreshConfig,
	refreshServers,
	requestTimeoutSecs,
	saveConfig,
	servers,
	serversError,
	serversLoading,
	showServers,
	timeoutError,
} from "./mcp/servers";

function ConfiguredServersSection(): VNode {
	const failure = serversError.value ? (
		<RetryNotice title={t("mcp:serversFailed")} retrying={serversLoading.value} onRetry={refreshServers}>
			{serversError.value}
		</RetryNotice>
	) : null;
	return (
		<Section title={t("mcp:configuredTitle")}>
			{failure}
			<RemovalNotices removals={partialRemovals} listed={servers.value.map(({ name }) => name)} />
			{servers.value.length > 0 ? (
				<List label={t("mcp:configuredTitle")}>
					{servers.value.map((server) => (
						<ServerRow key={server.name} server={server} />
					))}
				</List>
			) : failure ? null : serversLoading.value ? (
				<Loading block label={t("mcp:loadingServers")} />
			) : (
				<EmptyState icon="plug" title={t("mcp:noServers")}>
					{t("mcp:noServersHint")}
				</EmptyState>
			)}
		</Section>
	);
}

function TimeoutSection(): VNode {
	const unread = configError.value ? t("mcp:timeoutFailed", { error: configError.value }) : null;
	return (
		<Section
			title={t("mcp:requestTimeout")}
			hint={t("mcp:requestTimeoutHint")}
			actions={
				<Button size="sm" onClick={refreshConfig} busy={configLoading.value} disabled={configSaving.value}>
					{configLoading.value ? t("common:status.loading") : t("mcp:refreshTimeout")}
				</Button>
			}
		>
			<div className="flex flex-wrap items-start gap-3">
				<TextField
					type="number"
					min="1"
					step="1"
					className="min-w-40 max-w-80"
					label={t("mcp:timeoutSeconds")}
					error={timeoutError.value ?? unread}
					value={requestTimeoutSecs.value}
					onInput={(value) => {
						requestTimeoutSecs.value = value;
						timeoutError.value = null;
						configDirty.value = true;
					}}
				/>
				<div className="pt-6">
					<SaveButton
						saving={configSaving.value}
						disabled={configLoading.value || !configDirty.value}
						onClick={saveConfig}
					/>
				</div>
			</div>
		</Section>
	);
}

function HowItWorks(): VNode {
	return (
		<Disclosure label={t("mcp:howItWorks")}>
			<div className="flex flex-col gap-2">
				<FlowSteps
					steps={[t("mcp:flowAgent"), t("mcp:flowAntre"), t("mcp:flowLocalRemote"), t("mcp:flowExternalApi")]}
				/>
				<p className="an-type-small text-ink-muted">
					<RichText text={t("mcp:supportsBoth")} />
				</p>
			</div>
		</Disclosure>
	);
}

function McpPageComponent(): VNode {
	const adding = useSignal(false);
	useEffect(() => {
		refreshServers();
		refreshConfig();
		const off = onEvent("mcp.status", (payload: unknown) => {
			if (Array.isArray(payload)) showServers(payload as McpServer[]);
		});
		return off;
	}, []);

	return (
		<Page scrolls width="narrow">
			<PageHeader
				title={t("mcp:title")}
				subtitle={<RichText text={t("mcp:intro")} />}
				actions={
					<>
						<Button icon="refresh" busy={serversLoading.value} onClick={refreshServers}>
							{t("mcp:refresh")}
						</Button>
						<Button
							variant="primary"
							icon="plus"
							onClick={() => {
								adding.value = true;
							}}
						>
							{t("mcp:addServer")}
						</Button>
					</>
				}
			/>
			<ConfiguredServersSection />
			<FeaturedSection />
			<Disclosure label={t("mcp:advanced")}>
				<TimeoutSection />
			</Disclosure>
			<HowItWorks />
			{adding.value ? (
				<AddServerDialog
					onClose={() => {
						adding.value = false;
					}}
				/>
			) : null}
		</Page>
	);
}

let _mcpContainer: HTMLElement | null = null;

export function initMcp(container: HTMLElement): void {
	_mcpContainer = container;
	container.style.cssText = "flex-direction:column;padding:0;overflow:hidden;";
	render(<McpPageComponent />, container);
}

export function teardownMcp(): void {
	if (_mcpContainer) render(null, _mcpContainer);
	_mcpContainer = null;
}
