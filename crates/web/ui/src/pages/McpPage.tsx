import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { FlowSteps } from "../components/FlowSteps";
import { focusListAfterRemoval } from "../components/list-focus";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Disclosure } from "../components/ui/Disclosure";
import { TextField } from "../components/ui/Input";
import { List } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page, Section } from "../components/ui/Page";
import { SaveButton } from "../components/ui/SaveButton";
import { EmptyState, Loading } from "../components/ui/States";
import { onEvent } from "../events";
import { t } from "../i18n";
import { CustomServerSection, FeaturedSection } from "./mcp/AddServers";
import { ServerRow } from "./mcp/ServerRow";
import {
	configDirty,
	configError,
	configLoading,
	configSaving,
	type McpServer,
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
	const box = useRef<HTMLDivElement>(null);
	const failure = serversError.value ? (
		<Notice
			tone="error"
			title={t("mcp:serversFailed")}
			actions={
				<Button size="sm" busy={serversLoading.value} onClick={refreshServers}>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{serversError.value}
		</Notice>
	) : null;
	return (
		<Section title={t("mcp:configuredTitle")}>
			{failure}
			<div ref={box} tabIndex={-1}>
				{servers.value.length > 0 ? (
					<List label={t("mcp:configuredTitle")}>
						{servers.value.map((server) => (
							<ServerRow key={server.name} server={server} onRemoved={() => focusListAfterRemoval(box.current)} />
						))}
					</List>
				) : failure ? null : serversLoading.value ? (
					<Loading block label={t("mcp:loadingServers")} />
				) : (
					<EmptyState icon="plug" title={t("mcp:noServers")}>
						{t("mcp:noServersHint")}
					</EmptyState>
				)}
			</div>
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
					{configLoading.value ? t("common:status.loading") : t("common:actions.reload")}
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
	useEffect(() => {
		refreshServers();
		refreshConfig();
		const off = onEvent("mcp.status", (payload: unknown) => {
			if (Array.isArray(payload)) showServers(payload as McpServer[]);
		});
		return off;
	}, []);

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page width="narrow">
				<PageHeader
					title={t("mcp:title")}
					subtitle={<RichText text={t("mcp:intro")} />}
					actions={
						<Button icon="refresh" busy={serversLoading.value} onClick={refreshServers}>
							{t("mcp:refresh")}
						</Button>
					}
				/>
				<HowItWorks />
				<ConfiguredServersSection />
				<Notice tone="warn" title={t("mcp:trustTitle")}>
					<p>
						<RichText text={t("mcp:trustLocal")} />
					</p>
					<p>{t("mcp:trustRemote")}</p>
				</Notice>
				<FeaturedSection />
				<CustomServerSection />
				<TimeoutSection />
			</Page>
		</div>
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
