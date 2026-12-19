import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card, PageHeader } from "../../components/ui/Card";
import { Disclosure } from "../../components/ui/Disclosure";
import { SearchInput } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";

interface ToolEntry {
	name?: string;
	description?: string;
}

/** In the order of the page. */
const GROUPS = ["execution", "files", "sessions", "memory", "messages", "web", "skills", "mcp", "core"] as const;
type GroupId = (typeof GROUPS)[number];

/** The catalog carries no category, so the names decide. The first rule that matches wins. */
const GROUP_RULES: [GroupId, RegExp][] = [
	["mcp", /^mcp_/],
	["execution", /^(exec|process|node|sandbox|shell_|terminal_)|checkpoint/],
	["files", /^(Read|Write|Edit|MultiEdit|Glob|Grep)$|^(codebase|git|pr)_/],
	["sessions", /session|^(mark_chapter|wrap_up)$/],
	["memory", /memory/],
	["messages", /^(send|teams)_|channel|connector/],
	["web", /^(browser|web_)|fetch/],
	["skills", /skill/],
];

interface ToolGroup {
	id: GroupId;
	tools: ToolEntry[];
}

/** With more tools than this, the groups start folded. */
const FOLD_FROM = 25;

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

function groupOf(name: string): GroupId {
	return GROUP_RULES.find(([, rule]) => rule.test(name))?.[0] ?? "core";
}

function groupTools(tools: ToolEntry[]): ToolGroup[] {
	const sorted = [...tools].sort((left, right) => (left.name || "").localeCompare(right.name || ""));
	return GROUPS.map((id) => ({ id, tools: sorted.filter((tool) => groupOf(tool.name || "") === id) })).filter(
		(group) => group.tools.length > 0,
	);
}

function matches(tool: ToolEntry, query: string): boolean {
	const text = `${tool.name || ""} ${tool.description || ""}`.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.every((word) => text.includes(word));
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

function ToolList({ tools }: { tools: ToolEntry[] }): VNode {
	const [query, setQuery] = useState("");
	if (tools.length === 0) return <EmptyState icon="wrench" title={t("settings:tools.noneExposed")} />;
	const searched = query.trim();
	const groups = groupTools(searched ? tools.filter((tool) => matches(tool, searched)) : tools);
	return (
		<>
			<SearchInput label={t("settings:tools.search")} value={query} onInput={setQuery} />
			{groups.length === 0 ? (
				<EmptyState compact title={t("settings:tools.noMatch", { query: searched })} />
			) : (
				groups.map((group) => {
					const label = t(`settings:tools.group.${group.id}`);
					return (
						<Disclosure
							// A search opens the groups that have a match.
							key={`${group.id}-${!!searched}`}
							defaultOpen={!!searched || tools.length <= FOLD_FROM}
							label={
								<>
									{label} <Badge size="sm">{group.tools.length}</Badge>
								</>
							}
						>
							<List label={label}>
								{group.tools.map((tool) => (
									<ListRow
										key={tool.name}
										title={<span className="font-code">{tool.name}</span>}
										meta={tool.description || t("settings:tools.noDescription")}
									/>
								))}
							</List>
						</Disclosure>
					);
				})
			)}
		</>
	);
}

interface ToolsOverview {
	context: ToolsContextData;
	nodes: NodeInventoryEntry[];
}

function Overview({ context, nodes }: ToolsOverview): VNode {
	const session = context.session || {};
	const execution = context.execution || {};
	const sandbox = context.sandbox || {};
	const canCall = context.supportsTools !== false;
	const { pairedNodes, sshTargets } = summarizeRemoteExecInventory(nodes);
	const routes = [
		execution.mode === "sandbox" ? t("settings:tools.sandboxedCommands") : t("settings:tools.hostCommands"),
	];
	if (pairedNodes > 0) routes.push(t("settings:tools.pairedNodes", { count: pairedNodes }));
	if (sshTargets > 0) routes.push(t("settings:tools.sshTargets", { count: sshTargets }));
	if (pairedNodes === 0 && sshTargets === 0) routes.push(t("settings:tools.localOnly"));
	const model = [
		session.provider ? t("chat:provider", { name: session.provider }) : t("settings:tools.autoProvider"),
		session.label ? t("settings:tools.sessionLabel", { label: session.label }) : "",
	];
	const route = [
		sandbox.enabled
			? t("settings:tools.sandboxBackend", { backend: sandbox.backend || t("common:status.configured") })
			: "",
		execution.promptSymbol ? t("settings:tools.promptSymbol", { symbol: execution.promptSymbol }) : "",
		t("settings:tools.execRoutes"),
	];
	const tools = context.tools || [];
	return (
		<>
			<Card>
				<KeyValue
					items={[
						{
							label: t("settings:tools.toolCalling"),
							value: (
								<Fact detail={canCall ? t("settings:tools.available") : t("settings:tools.chatOnly")}>
									<Badge size="sm" tone={canCall ? "ok" : "warn"}>
										{canCall ? t("common:status.enabled") : t("common:status.disabled")}
									</Badge>
									<span>{t("settings:tools.registeredCount", { count: tools.length })}</span>
								</Fact>
							),
						},
						{
							label: t("settings:tools.activeModel"),
							value: (
								<Fact detail={model.filter(Boolean).join(" ")}>
									{session.model || t("settings:tools.defaultModel")}
								</Fact>
							),
						},
						{
							label: t("settings:tools.executionRoutes"),
							value: (
								<Fact detail={<RichText text={route.filter(Boolean).join(" ")} />}>{routes.join(" \u00b7 ")}</Fact>
							),
						},
					]}
				/>
			</Card>
			{canCall ? null : (
				<Notice tone="warn">
					<RichText text={t("settings:tools.unavailable")} />
				</Notice>
			)}
			<Section title={t("settings:tools.registered")}>
				<ToolList tools={tools} />
			</Section>
		</>
	);
}

export function ToolsSection(): VNode {
	const [loading, setLoading] = useState(true);
	const [overview, setOverview] = useState<ToolsOverview | null>(null);
	const [failure, setFailure] = useState<string | null>(null);

	async function load(): Promise<void> {
		setLoading(true);
		const [context, nodes] = await Promise.all([
			sendRpc<ToolsContextData>("chat.context", {}),
			sendRpc<NodeInventoryEntry[]>("node.list", {}),
		]);
		if (context.ok) {
			const list = nodes.ok && Array.isArray(nodes.payload) ? nodes.payload : [];
			setOverview({ context: context.payload || {}, nodes: list });
		}
		setFailure(context.ok ? null : context.error?.message || t("common:errors.unknown"));
		setLoading(false);
	}

	useEffect(() => {
		void load();
	}, []);

	return (
		<div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("settings:nav.items.tools")}
					subtitle={t("settings:tools.intro")}
					actions={
						<Button icon="refresh" busy={loading} onClick={load}>
							{loading ? t("settings:tools.refreshing") : t("skills:refresh")}
						</Button>
					}
				/>
				{failure ? (
					<Notice
						tone="error"
						title={t("settings:tools.loadFailed")}
						actions={
							<Button size="sm" busy={loading} onClick={load}>
								{t("common:actions.retry")}
							</Button>
						}
					>
						{failure}
					</Notice>
				) : null}
				{overview ? <Overview {...overview} /> : failure ? null : <Loading block label={t("settings:tools.loading")} />}
			</Page>
		</div>
	);
}
