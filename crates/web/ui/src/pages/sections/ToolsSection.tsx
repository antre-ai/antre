import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card, PageHeader } from "../../components/ui/Card";
import { KeyValue } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcResponse } from "./_shared";

interface ToolEntry {
	name?: string;
	description?: string;
}

interface ToolGroup {
	label: string;
	tools: ToolEntry[];
}

interface ToolsContextData {
	session?: { model?: string; provider?: string; label?: string };
	execution?: { mode?: string; promptSymbol?: string };
	sandbox?: { enabled?: boolean; backend?: string };
	tools?: ToolEntry[];
	supportsTools?: boolean;
	mcpDisabled?: boolean;
}

interface NodeInventoryEntry {
	platform?: string;
	[key: string]: unknown;
}

interface RemoteExecSummary {
	pairedNodes: number;
	sshTargets: number;
}

export function toolsOverviewCategory(name: string | undefined): string {
	if (typeof name !== "string" || !name) return "Core";
	if (name.startsWith("mcp__")) return "MCP";
	if (name === "exec" || name.startsWith("node") || name.startsWith("sandbox") || name.includes("checkpoint")) {
		return "Execution";
	}
	if (name.startsWith("session") || name.startsWith("sessions_")) return "Sessions";
	if (name.startsWith("memory") || name.includes("memory")) return "Memory";
	if (name.startsWith("browser") || name.startsWith("web_") || name.includes("screenshot") || name.includes("fetch")) {
		return "Web & Browser";
	}
	if (name.startsWith("skill") || name.includes("skill")) return "Skills";
	return "Core";
}

export function groupToolsForOverview(tools: ToolEntry[]): ToolGroup[] {
	const grouped = new Map<string, ToolEntry[]>();
	(tools || []).forEach((tool) => {
		const category = toolsOverviewCategory(tool?.name);
		if (!grouped.has(category)) grouped.set(category, []);
		grouped.get(category)?.push(tool);
	});
	const order = ["Execution", "Sessions", "Memory", "Web & Browser", "Skills", "MCP", "Core"];
	return order
		.filter((label) => grouped.has(label))
		.map((label) => ({
			label,
			tools:
				grouped
					.get(label)
					?.slice()
					.sort((left, right) => String(left?.name || "").localeCompare(String(right?.name || ""))) ?? [],
		}));
}

function summarizeRemoteExecInventory(entries: NodeInventoryEntry[]): RemoteExecSummary {
	const summary: RemoteExecSummary = { pairedNodes: 0, sshTargets: 0 };
	(entries || []).forEach((entry) => {
		if (!entry || typeof entry !== "object") return;
		if (entry.platform === "ssh") {
			summary.sshTargets += 1;
			return;
		}
		summary.pairedNodes += 1;
	});
	return summary;
}

function Fact({ children, detail }: { children: ComponentChildren; detail: ComponentChildren }): VNode {
	return (
		<div className="flex flex-col gap-1 py-1">
			<div className="flex flex-wrap items-center gap-2 text-ink-strong">{children}</div>
			<div className="an-type-small text-ink-muted">{detail}</div>
		</div>
	);
}

export function ToolsSection(): VNode {
	const [loadingTools, setLoadingTools] = useState(true);
	const [toolData, setToolData] = useState<ToolsContextData | null>(null);
	const [nodeInventory, setNodeInventory] = useState<NodeInventoryEntry[]>([]);
	const [toolsErr, setToolsErr] = useState<string | null>(null);

	function loadToolsOverview(): void {
		setLoadingTools(true);
		setToolsErr(null);
		Promise.allSettled([sendRpc("chat.context", {}), sendRpc("node.list", {})])
			.then((results) => {
				const contextResult = results[0];
				if (contextResult.status !== "fulfilled" || !(contextResult.value as RpcResponse)?.ok) {
					const errValue = contextResult.status === "fulfilled" ? (contextResult.value as RpcResponse) : null;
					throw new Error(errValue?.error?.message || t("settings:tools.loadFailed"));
				}
				const nextToolData = ((contextResult.value as RpcResponse).payload || {}) as ToolsContextData;
				const nodesResult = results[1];
				const nextNodeInventory =
					nodesResult.status === "fulfilled" &&
					(nodesResult.value as RpcResponse)?.ok &&
					Array.isArray((nodesResult.value as RpcResponse).payload)
						? ((nodesResult.value as RpcResponse).payload as NodeInventoryEntry[])
						: [];
				setToolData(nextToolData);
				setNodeInventory(nextNodeInventory);
				setLoadingTools(false);
			})
			.catch((error: Error) => {
				setLoadingTools(false);
				setToolsErr(error.message);
			});
	}

	useEffect(() => {
		loadToolsOverview();
	}, []);

	const data = toolData || ({} as ToolsContextData);
	const session = data.session || {};
	const execution = data.execution || {};
	const sandbox = data.sandbox || {};
	const tools: ToolEntry[] = Array.isArray(data.tools) ? data.tools : [];
	const toolGroups = groupToolsForOverview(tools);
	const remoteExecInventory = summarizeRemoteExecInventory(nodeInventory);
	const routeDetails: string[] = [];
	routeDetails.push(
		execution.mode === "sandbox" ? t("settings:tools.sandboxedCommands") : t("settings:tools.hostCommands"),
	);
	if (remoteExecInventory.pairedNodes > 0) {
		routeDetails.push(t("settings:tools.pairedNodes", { count: remoteExecInventory.pairedNodes }));
	}
	if (remoteExecInventory.sshTargets > 0) {
		routeDetails.push(t("settings:tools.sshTargets", { count: remoteExecInventory.sshTargets }));
	}
	if (remoteExecInventory.pairedNodes === 0 && remoteExecInventory.sshTargets === 0) {
		routeDetails.push(t("settings:tools.localOnly"));
	}

	return (
		<div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("settings:nav.items.tools")}
					subtitle={t("settings:tools.intro")}
					actions={
						<Button icon="refresh" busy={loadingTools} onClick={loadToolsOverview}>
							{loadingTools ? t("settings:tools.refreshing") : t("skills:refresh")}
						</Button>
					}
				/>

				{toolsErr ? <Notice tone="error">{toolsErr}</Notice> : null}

				<Card>
					<KeyValue
						items={[
							{
								label: t("settings:tools.toolCalling"),
								value: (
									<Fact
										detail={data.supportsTools === false ? t("settings:tools.chatOnly") : t("settings:tools.available")}
									>
										<Badge size="sm" tone={data.supportsTools === false ? "warn" : "ok"}>
											{data.supportsTools === false ? t("common:status.disabled") : t("common:status.enabled")}
										</Badge>
										<span>{t("settings:tools.registeredCount", { count: tools.length })}</span>
									</Fact>
								),
							},
							{
								label: t("settings:tools.activeModel"),
								value: (
									<Fact
										detail={
											<>
												{session.provider
													? t("chat:provider", { name: session.provider })
													: t("settings:tools.autoProvider")}
												{session.label ? ` ${t("settings:tools.sessionLabel", { label: session.label })}` : ""}
											</>
										}
									>
										{session.model || t("settings:tools.defaultModel")}
									</Fact>
								),
							},
							{
								label: t("settings:tools.executionRoutes"),
								value: (
									<Fact
										detail={
											<>
												{sandbox.enabled
													? `${t("settings:tools.sandboxBackend", { backend: sandbox.backend || t("common:status.configured") })} `
													: ""}
												{execution.promptSymbol
													? `${t("settings:tools.promptSymbol", { symbol: execution.promptSymbol })} `
													: ""}
												<RichText text={t("settings:tools.execRoutes")} />
											</>
										}
									>
										{routeDetails.join(" \u00b7 ")}
									</Fact>
								),
							},
						]}
					/>
				</Card>

				{data.supportsTools === false ? (
					<Notice tone="warn">
						<RichText text={t("settings:tools.unavailable")} />
					</Notice>
				) : null}

				<Section title={t("settings:tools.registered")} actions={<Badge>{tools.length}</Badge>}>
					{toolGroups.length === 0 ? (
						<EmptyState compact title={t("settings:tools.noneExposed")} />
					) : (
						<div className="flex flex-col gap-6">
							{toolGroups.map((group) => (
								<div key={group.label} className="flex flex-col gap-2">
									<h4 className="an-type-label text-ink-muted">
										{group.label} {"\u00b7"} {group.tools.length}
									</h4>
									<List label={group.label}>
										{group.tools.map((tool) => (
											<ListRow
												key={tool.name}
												title={<span className="font-code">{tool.name}</span>}
												badges={
													tool.name?.startsWith("mcp__") ? <Badge size="sm">{t("settings:nav.items.mcp")}</Badge> : null
												}
												meta={tool.description || t("settings:tools.noDescription")}
											/>
										))}
									</List>
								</div>
							))}
						</div>
					)}
				</Section>
			</Page>
		</div>
	);
}
