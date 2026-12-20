// ── What the model gets: the /context card ───────────────────

import type { VNode } from "preact";
import { Badge, type BadgeProps } from "../../components/ui/Badge";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { Notice } from "../../components/ui/Notice";
import { formatBytes, formatCompact, formatNumber, formatPercent } from "../../format";
import { t, useTranslation } from "../../i18n";
import { idKey, serverText } from "../../server-text";
import { type ContextBreakdownData, ContextGrid } from "./ContextGrid";
import { addThreadCard, Facts, Note, ThreadCard } from "./thread-card";

interface ContextFile {
	path: string;
	size?: number;
}

interface SessionData {
	key?: string;
	messageCount?: number;
	model?: string;
	provider?: string;
	label?: string;
}

interface ProjectData {
	label?: string;
	directory?: string;
	systemPrompt?: string;
	contextFiles?: ContextFile[];
}

interface SandboxData {
	enabled?: boolean;
	backend?: string;
	mode?: string;
	scope?: string;
	workspaceMount?: string;
	image?: string;
	containerName?: string;
}

interface ExecutionData {
	mode?: string;
	promptSymbol?: string;
}

/** How much of the model's window a conversation may fill before it compacts. */
interface AutoCompactWindow {
	model: string;
	tokens: number;
	source: "model" | "general" | "window";
}

interface TokenUsageData {
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	total?: number;
	currentInputTokens?: number;
	currentOutputTokens?: number;
	currentCacheReadTokens?: number;
	currentCacheWriteTokens?: number;
	currentTotal?: number;
	estimatedNextInputTokens?: number;
	contextWindow?: number;
	contextWindowKnown?: boolean;
	compactThreshold?: number;
	autoCompactWindow?: AutoCompactWindow | null;
	/** Why automatic compaction is paused; null while it works. */
	autoCompactionPaused?: string | null;
}

export interface PromptMemoryData {
	mode?: string;
	present?: boolean;
	chars?: number;
	fileSource?: string;
	path?: string;
	snapshotActive?: boolean;
}

interface ToolData {
	name: string;
	description?: string;
}

interface SkillData extends ToolData {
	source?: string;
}

interface McpServerData {
	name: string;
	state?: string;
	tool_count?: number;
}

export interface ContextData {
	session?: SessionData;
	project?: ProjectData | null;
	tools?: ToolData[];
	skills?: SkillData[];
	mcpServers?: McpServerData[];
	mcpDisabled?: boolean;
	sandbox?: SandboxData;
	execution?: ExecutionData;
	tokenUsage?: TokenUsageData;
	promptMemory?: PromptMemoryData | null;
	supportsTools?: boolean;
	breakdown?: ContextBreakdownData | null;
}

// ── Prompt memory ────────────────────────────────────────────

function memoryMode(mode: string | undefined): string {
	if (mode === "frozen-at-session-start") return t("chat:ctx.frozen");
	if (mode === "live-reload") return t("chat:ctx.liveReload");
	return mode || t("common:labels.unknown");
}

function memorySource(source: string | undefined): string {
	if (source === "agent_workspace") return t("chat:ctx.agentWorkspace");
	if (source === "root_workspace") return t("chat:ctx.rootWorkspace");
	return source || t("common:labels.unknown");
}

/** "1,234 characters" */
export function charsText(count: number): string {
	return t("chat:ctx.chars", { count, shown: formatNumber(count) });
}

export function promptMemorySummary(memory: PromptMemoryData | null | undefined): string {
	if (!memory) return t("chat:ctx.memoryUnavailable");
	return [
		memoryMode(memory.mode),
		memory.snapshotActive ? t("chat:ctx.snapshotActive") : "",
		memory.present ? charsText(Number(memory.chars || 0)) : t("chat:ctx.memoryEmpty"),
	]
		.filter(Boolean)
		.join(" · ");
}

/** Where the memory comes from. */
export function promptMemoryOrigin(memory: PromptMemoryData): string {
	return [memory.fileSource ? memorySource(memory.fileSource) : "", memory.path ?? ""].filter(Boolean).join(" · ");
}

// ── Parts ────────────────────────────────────────────────────

/** Keeps the facts that are known. */
function known(items: Array<KeyValueItem | false | 0 | "" | null | undefined>): KeyValueItem[] {
	return items.filter((item): item is KeyValueItem => Boolean(item));
}

function yesNo(value: boolean | undefined): string {
	return value ? t("common:status.yes") : t("common:status.no");
}

interface NameTagsProps {
	tags: Array<{ name: string; title?: string; tone?: BadgeProps["tone"] }>;
}

function NameTags({ tags }: NameTagsProps): VNode {
	return (
		<div className="flex flex-wrap gap-1">
			{tags.map(({ name, title, tone = "neutral" }) => (
				<Badge key={name} size="sm" tone={tone} title={title}>
					{name}
				</Badge>
			))}
		</div>
	);
}

interface PartProps {
	data: ContextData;
}

function SessionPart({ data }: PartProps): VNode {
	const { key, messageCount, model, provider, label } = data.session ?? {};
	return (
		<Facts title={t("chat:ctx.sec.session")}>
			<KeyValue
				items={known([
					{ label: t("chat:ctx.row.key"), value: key || t("common:labels.unknown"), mono: true },
					{ label: t("chat:ctx.row.messages"), value: formatNumber(messageCount || 0) },
					{ label: t("chat:ctx.row.model"), value: model || t("chat:ctx.default"), mono: true },
					provider && { label: t("chat:ctx.row.provider"), value: provider, mono: true },
					label && { label: t("chat:ctx.row.name"), value: label },
					{
						label: t("chat:ctx.toolSupport"),
						value: yesNo(data.supportsTools !== false),
					},
				])}
			/>
		</Facts>
	);
}

function ProjectPart({ data }: PartProps): VNode {
	const { project } = data;
	if (!project) {
		return (
			<Facts title={t("chat:ctx.sec.project")}>
				<Note>{t("chat:ctx.noProject")}</Note>
			</Facts>
		);
	}
	const { label, directory, systemPrompt, contextFiles = [] } = project;
	return (
		<>
			<Facts title={t("chat:ctx.sec.project")}>
				<KeyValue
					items={known([
						{ label: t("chat:ctx.row.name"), value: label || t("chat:ctx.unnamed") },
						directory && { label: t("chat:ctx.row.directory"), value: directory, mono: true },
						systemPrompt && {
							label: t("chat:ctx.systemPrompt"),
							value: charsText(systemPrompt.length),
						},
					])}
				/>
			</Facts>
			{contextFiles.length > 0 ? (
				<Facts title={t("chat:ctx.contextFiles", { count: contextFiles.length })}>
					<KeyValue
						items={contextFiles.map((file) => ({ label: file.path, value: formatBytes(file.size ?? 0), mono: true }))}
					/>
				</Facts>
			) : null}
		</>
	);
}

interface NamesPartProps {
	title: string;
	/** Why there is none, when the model or the session turned them off. */
	disabled: string | false | undefined;
	empty: string;
	tags: NameTagsProps["tags"];
}

function NamesPart({ title, disabled, empty, tags }: NamesPartProps): VNode {
	return (
		<Facts title={title}>
			{disabled ? <Note>{disabled}</Note> : tags.length > 0 ? <NameTags tags={tags} /> : <Note>{empty}</Note>}
		</Facts>
	);
}

function SkillsPart({ data }: PartProps): VNode {
	return (
		<NamesPart
			title={t("chat:ctx.skillsPlugins")}
			disabled={data.supportsTools === false && t("chat:ctx.skillsDisabled")}
			empty={t("chat:ctx.noSkills")}
			tags={(data.skills ?? []).map(({ name, description, source }) => {
				const fromPlugin = source === "plugin";
				const kind = fromPlugin ? t("chat:ctx.plugin") : t("chat:ctx.skill");
				return {
					name,
					title: [kind, description].filter(Boolean).join(" · "),
					tone: fromPlugin ? "accent" : "neutral",
				};
			})}
		/>
	);
}

function McpPart({ data }: PartProps): VNode {
	const running = (data.mcpServers ?? []).filter((server) => server.state === "running");
	return (
		<NamesPart
			title={t("chat:ctx.sec.mcpTools")}
			disabled={
				(data.supportsTools === false && t("chat:ctx.mcpDisabledModel")) ||
				(data.mcpDisabled && t("chat:ctx.mcpDisabledSession"))
			}
			empty={t("chat:ctx.noMcp")}
			tags={running.map(({ name, tool_count }) => ({
				name,
				title: t("chat:ctx.toolCount", { count: tool_count ?? 0 }),
			}))}
		/>
	);
}

function ToolsPart({ data }: PartProps): VNode {
	return (
		<NamesPart
			title={t("chat:ctx.sec.tools")}
			disabled={data.supportsTools === false && t("chat:ctx.toolsDisabled")}
			empty={t("chat:ctx.noTools")}
			tags={(data.tools ?? []).map(({ name, description }) => ({ name, title: description }))}
		/>
	);
}

function commandRoute({ mode, promptSymbol }: ExecutionData): string {
	if (!mode) return "";
	const route = mode === "sandbox" ? t("chat:sandboxed") : t("chat:sandboxDirect");
	return promptSymbol ? `${route} (${promptSymbol})` : route;
}

function SandboxPart({ data }: PartProps): VNode {
	const { enabled, backend, mode, scope, workspaceMount, image, containerName } = data.sandbox ?? {};
	const route = commandRoute(data.execution ?? {});
	return (
		<Facts title={t("chat:ctx.sec.sandbox")}>
			<KeyValue
				items={known([
					{ label: t("chat:ctx.row.enabledRow"), value: yesNo(enabled) },
					route && { label: t("chat:ctx.commandRoute"), value: route },
					backend && { label: t("chat:context.backend"), value: backend },
					mode && { label: t("chat:context.mode"), value: mode },
					scope && { label: t("chat:context.scope"), value: scope },
					workspaceMount && { label: t("chat:ctx.workspaceMount"), value: workspaceMount },
					image && { label: t("chat:context.image"), value: image, mono: true },
					containerName && { label: t("chat:context.container"), value: containerName, mono: true },
				])}
			/>
		</Facts>
	);
}

function MemoryPart({ data }: PartProps): VNode {
	const memory = data.promptMemory;
	return (
		<Facts title={t("chat:ctx.promptMemory")}>
			<KeyValue
				items={known([
					{ label: t("chat:ctx.row.status"), value: promptMemorySummary(memory) },
					memory && { label: t("chat:ctx.row.mode"), value: memoryMode(memory.mode) },
					memory && { label: t("chat:ctx.row.present"), value: yesNo(memory.present) },
					memory && { label: t("chat:ctx.row.charsRow"), value: formatNumber(Number(memory.chars || 0)) },
					memory?.fileSource && { label: t("chat:ctx.row.source"), value: memorySource(memory.fileSource) },
					memory?.path && { label: t("chat:ctx.row.path"), value: memory.path, mono: true },
				])}
			/>
		</Facts>
	);
}

function compactAtLabel(usage: TokenUsageData): string {
	const threshold = usage.compactThreshold || 0;
	const limit = usage.autoCompactWindow;
	if (limit && limit.source !== "window" && threshold >= limit.tokens) return formatCompact(threshold);
	const contextWindow = usage.contextWindow || 0;
	const percent = formatPercent(contextWindow > 0 ? threshold / contextWindow : 0);
	return t("chat:context.compactAtWindow", { threshold: formatCompact(threshold), percent });
}

function modelWindowLabel(usage: TokenUsageData): string {
	if (usage.contextWindowKnown === false) return t("common:labels.contextUnknown");
	return formatCompact(usage.contextWindow ?? 0);
}

export function compactWindowLabel(source: string, tokens: number): string {
	const size = formatCompact(tokens);
	return serverText(`chat:context.compactWindowFrom.${idKey(source)}`, size, { size });
}

function contextLeft(usage: TokenUsageData, nextInput: number): string {
	if (usage.contextWindowKnown === false) return t("common:labels.contextUnknown");
	const contextWindow = usage.contextWindow ?? 0;
	if (contextWindow <= 0) return "";
	return t("chat:ctx.pctOf", {
		pct: formatPercent(Math.max(0, 1 - nextInput / contextWindow)),
		total: formatCompact(contextWindow),
	});
}

function TokensPart({ data }: PartProps): VNode {
	const usage = data.tokenUsage ?? {};
	const currentInput = usage.currentInputTokens || usage.inputTokens || 0;
	const currentOutput = usage.currentOutputTokens || 0;
	const nextInput = usage.estimatedNextInputTokens || currentInput;
	const left = contextLeft(usage, nextInput);
	const tokens = (label: string, count: number | undefined): KeyValueItem => ({
		label,
		value: formatCompact(count || 0),
	});
	return (
		<Facts title={t("chat:ctx.tokenUsage")}>
			<KeyValue
				items={known([
					tokens(t("chat:ctx.sessionInput"), usage.inputTokens),
					tokens(t("chat:ctx.sessionOutput"), usage.outputTokens),
					usage.cacheReadTokens && tokens(t("chat:ctx.sessionCached"), usage.cacheReadTokens),
					usage.cacheWriteTokens && tokens(t("chat:ctx.sessionCacheWrites"), usage.cacheWriteTokens),
					tokens(t("chat:ctx.sessionTotal"), usage.total),
					tokens(t("chat:ctx.currentInput"), currentInput),
					tokens(t("chat:ctx.currentOutput"), currentOutput),
					usage.currentCacheReadTokens && tokens(t("chat:ctx.currentCached"), usage.currentCacheReadTokens),
					usage.currentCacheWriteTokens && tokens(t("chat:ctx.currentCacheWrites"), usage.currentCacheWriteTokens),
					tokens(t("chat:ctx.currentTotal"), usage.currentTotal || currentInput + currentOutput),
					tokens(t("chat:ctx.nextInput"), nextInput),
					left && { label: t("chat:ctx.contextLeft"), value: left },
					usage.contextWindow && { label: t("chat:context.modelWindow"), value: modelWindowLabel(usage) },
					usage.autoCompactWindow && {
						label: t("chat:context.compactWindow"),
						value: compactWindowLabel(usage.autoCompactWindow.source, usage.autoCompactWindow.tokens),
					},
					usage.compactThreshold && { label: t("chat:context.compactAt"), value: compactAtLabel(usage) },
					usage.autoCompactionPaused && {
						label: t("chat:context.compactPausedLabel"),
						value: t("chat:context.compactPausedValue"),
					},
				])}
			/>
		</Facts>
	);
}

/** Everything the model gets, part by part. */
export function ContextParts({ data }: PartProps): VNode {
	return (
		<>
			<SessionPart data={data} />
			<ProjectPart data={data} />
			<SkillsPart data={data} />
			<McpPart data={data} />
			<ToolsPart data={data} />
			<SandboxPart data={data} />
			<MemoryPart data={data} />
			<TokensPart data={data} />
		</>
	);
}

interface ContextCardProps {
	data: ContextData;
}

function ContextCard({ data }: ContextCardProps): VNode {
	const { t: chatT } = useTranslation("chat");
	return (
		<ThreadCard icon="graph" title={chatT("ctx.title")} data-testid="context-card">
			{data.supportsTools === false ? (
				<Notice compact tone="warn">
					{chatT("ctx.chatOnly")}
				</Notice>
			) : null}
			{data.breakdown ? <ContextGrid data={data.breakdown} /> : null}
			<ContextParts data={data} />
		</ThreadCard>
	);
}

export function addContextCard(data: ContextData): void {
	addThreadCard(<ContextCard data={data} />);
}
