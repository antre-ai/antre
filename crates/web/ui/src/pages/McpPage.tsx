import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { FlowSteps } from "../components/FlowSteps";
import { focusListAfterRemoval } from "../components/list-focus";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { Card, PageHeader } from "../components/ui/Card";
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
	configLoading,
	configSaving,
	type McpServer,
	refreshConfig,
	refreshServers,
	requestTimeoutSecs,
	saveConfig,
	servers,
	serversLoading,
} from "./mcp/servers";

function ConfiguredServersSection(): VNode {
	const box = useRef<HTMLDivElement>(null);
	return (
		<Section title={t("mcp:configuredTitle")}>
			<div ref={box} tabIndex={-1}>
				{servers.value.length > 0 ? (
					<List label={t("mcp:configuredTitle")}>
						{servers.value.map((server) => (
							<ServerRow key={server.name} server={server} onRemoved={() => focusListAfterRemoval(box.current)} />
						))}
					</List>
				) : serversLoading.value ? (
					<Loading block label={t("mcp:loadingServers")} />
				) : (
					<EmptyState icon="plug" title={t("mcp:noServers")} />
				)}
			</div>
		</Section>
	);
}

function ConfigSection(): VNode {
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
			<div className="flex flex-wrap items-end gap-3">
				<TextField
					type="number"
					min="1"
					step="1"
					className="w-40"
					label={t("mcp:timeoutSeconds")}
					value={requestTimeoutSecs.value}
					onInput={(value) => {
						requestTimeoutSecs.value = value;
						configDirty.value = true;
					}}
				/>
				<SaveButton
					saving={configSaving.value}
					disabled={configLoading.value || !configDirty.value}
					onClick={saveConfig}
				/>
			</div>
		</Section>
	);
}

function Intro(): VNode {
	return (
		<Card>
			<p className="an-type-body">
				<strong>{t("mcp:introTitle")}</strong> {t("mcp:introShort")}
			</p>
			<FlowSteps steps={[t("mcp:flowAgent"), t("mcp:flowAntre"), t("mcp:flowLocalRemote"), t("mcp:flowExternalApi")]} />
			<p className="an-type-small text-ink-muted">
				<RichText text={t("mcp:supportsBoth")} />
			</p>
		</Card>
	);
}

function McpPageComponent(): VNode {
	useEffect(() => {
		refreshServers();
		refreshConfig();
		const off = onEvent("mcp.status", (payload: unknown) => {
			if (Array.isArray(payload)) servers.value = payload as McpServer[];
		});
		return off;
	}, []);

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page width="narrow">
				<PageHeader
					title={t("mcp:title")}
					actions={
						<Button icon="refresh" busy={serversLoading.value} onClick={refreshServers}>
							{t("mcp:refresh")}
						</Button>
					}
				/>
				<Intro />
				<Notice tone="warn" title={t("mcp:trustTitle")}>
					<p>
						<RichText text={t("mcp:trustLocal")} />
					</p>
					<p>{t("mcp:trustRemote")}</p>
				</Notice>
				<ConfigSection />
				<CustomServerSection />
				<FeaturedSection />
				<ConfiguredServersSection />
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
