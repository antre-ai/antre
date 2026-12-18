// ── Context card rendering ───────────────────────────────────

import { smartScrollToBottom } from "../../chat-ui";
import { formatBytes, formatCompact, formatNumber, formatPercent } from "../../format";
import { t } from "../../i18n";
import * as S from "../../state";
import { type ContextBreakdownData, renderContextGrid } from "./context-grid";
import { slashInjectStyles } from "./slash-commands";
import { appendNode } from "./transcript/actions";

// ── Types ────────────────────────────────────────────────────

interface ContextFile {
	path: string;
	size?: number;
}

export interface SessionData {
	key?: string;
	messageCount?: number;
	model?: string;
	provider?: string;
	label?: string;
}

export interface ProjectData {
	label?: string;
	directory?: string;
	systemPrompt?: string;
	contextFiles?: ContextFile[];
}

export interface SandboxData {
	enabled?: boolean;
	backend?: string;
	mode?: string;
	scope?: string;
	workspaceMount?: string;
	image?: string;
	containerName?: string;
}

export interface ExecutionData {
	mode?: string;
	promptSymbol?: string;
}

export interface TokenUsageData {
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
	compactCeiling?: number | null;
}

export interface WorkspaceFile {
	name?: string;
	truncated?: boolean;
	original_chars?: number;
	limit_chars?: number;
	truncated_chars?: number;
}

export interface PromptMemoryData {
	mode?: string;
	present?: boolean;
	chars?: number;
	fileSource?: string;
	path?: string;
	snapshotActive?: boolean;
}

export interface ContextData {
	session?: SessionData;
	project?: ProjectData | null;
	tools?: Array<{ name: string; description?: string }>;
	skills?: Array<{ name: string; description?: string; source?: string }>;
	mcpServers?: Array<{ name: string; state?: string; tool_count?: number }>;
	mcpDisabled?: boolean;
	sandbox?: SandboxData;
	execution?: ExecutionData;
	tokenUsage?: TokenUsageData;
	promptMemory?: PromptMemoryData | null;
	supportsTools?: boolean;
	breakdown?: ContextBreakdownData | null;
}

// ── DOM helpers ──────────────────────────────────────────────

export function ctxEl(tag: string, cls: string, text?: string): HTMLElement {
	const el = document.createElement(tag);
	if (cls) el.className = cls;
	if (text !== undefined) el.textContent = text;
	return el;
}

export function ctxRow(label: string, value: string, mono?: boolean): HTMLElement {
	const row = ctxEl("div", "ctx-row");
	row.appendChild(ctxEl("span", "ctx-label", label));
	row.appendChild(ctxEl("span", `ctx-value${mono ? " mono" : ""}`, value));
	return row;
}

export function ctxSection(title: string): HTMLElement {
	const sec = ctxEl("div", "ctx-section");
	sec.appendChild(ctxEl("div", "ctx-section-title", title));
	return sec;
}

// ── Prompt memory helpers ────────────────────────────────────

export function formatPromptMemoryMode(mode: string | undefined): string {
	if (mode === "frozen-at-session-start") return t("chat:ctx.frozen");
	if (mode === "live-reload") return t("chat:ctx.liveReload");
	return mode || "unknown";
}

export function formatPromptMemorySource(source: string | undefined): string {
	if (source === "agent_workspace") return t("chat:ctx.agentWorkspace");
	if (source === "root_workspace") return t("chat:ctx.rootWorkspace");
	return source || "unknown";
}

export function buildPromptMemorySummary(promptMemory: PromptMemoryData | null): string {
	if (!promptMemory) return "Unavailable";
	const parts: string[] = [formatPromptMemoryMode(promptMemory.mode)];
	if (promptMemory.snapshotActive) parts.push("snapshot active");
	parts.push(promptMemory.present ? `${formatNumber(Number(promptMemory.chars || 0))} chars` : "empty");
	return parts.join(" \u00b7 ");
}

export function promptMemoryDetailParts(promptMemory: PromptMemoryData | null): string[] {
	if (!promptMemory) return [];
	const parts: string[] = [];
	if (promptMemory.fileSource) parts.push(`source ${formatPromptMemorySource(promptMemory.fileSource)}`);
	if (promptMemory.path) parts.push(promptMemory.path);
	return parts;
}

// ── Section renderers ────────────────────────────────────────

export function renderContextSessionSection(card: HTMLElement, data: ContextData): void {
	const sess = data.session ?? {};
	const sec = ctxSection(t("chat:ctx.sec.session"));
	sec.appendChild(ctxRow(t("chat:ctx.row.key"), sess.key || t("common:errors.unknown"), true));
	sec.appendChild(ctxRow(t("chat:ctx.row.messages"), String(sess.messageCount || 0)));
	sec.appendChild(ctxRow(t("chat:ctx.row.model"), sess.model || t("chat:ctx.default"), true));
	if (sess.provider) sec.appendChild(ctxRow(t("chat:ctx.row.provider"), sess.provider, true));
	if (sess.label) sec.appendChild(ctxRow(t("chat:ctx.row.label"), sess.label));
	sec.appendChild(
		ctxRow(
			t("chat:ctx.toolSupport"),
			data.supportsTools === false ? t("common:status.disabled") : t("chat:ctx.enabled"),
		),
	);
	card.appendChild(sec);
}

export function renderContextProjectSection(card: HTMLElement, data: ContextData): void {
	const proj = data.project;
	const sec = ctxSection(t("chat:ctx.sec.project"));
	if (proj) {
		sec.appendChild(ctxRow(t("chat:ctx.row.name"), proj.label || t("chat:ctx.unnamed")));
		if (proj.directory) sec.appendChild(ctxRow(t("chat:ctx.row.directory"), proj.directory, true));
		if (proj.systemPrompt)
			sec.appendChild(ctxRow(t("chat:ctx.systemPrompt"), t("chat:ctx.chars", { count: proj.systemPrompt.length })));
		const ctxFiles: ContextFile[] = proj.contextFiles || [];
		if (ctxFiles.length > 0) {
			const fl = ctxEl("div", "ctx-section-title", t("chat:ctx.contextFiles", { count: ctxFiles.length }));
			fl.classList.add("spaced");
			sec.appendChild(fl);
			ctxFiles.forEach((f) => {
				const row = ctxEl("div", "ctx-file");
				row.appendChild(ctxEl("span", "ctx-file-path", f.path));
				row.appendChild(ctxEl("span", "ctx-file-size", formatBytes(f.size ?? 0)));
				sec.appendChild(row);
			});
		}
	} else {
		sec.appendChild(ctxEl("div", "ctx-empty", t("chat:ctx.noProject")));
	}
	card.appendChild(sec);
}

export function renderContextToolsSection(card: HTMLElement, data: ContextData): void {
	const tools = data.tools || [];
	const sec = ctxSection(t("chat:ctx.sec.tools"));
	if (data.supportsTools === false) {
		sec.appendChild(ctxEl("div", "ctx-disabled", t("chat:ctx.toolsDisabled")));
	} else if (tools.length > 0) {
		const wrap = ctxEl("div", "ctx-tool-wrap");
		tools.forEach((t) => {
			const tag = ctxEl("span", "ctx-tag");
			tag.appendChild(ctxEl("span", "ctx-tag-dot"));
			tag.appendChild(document.createTextNode(t.name));
			tag.title = t.description || "";
			wrap.appendChild(tag);
		});
		sec.appendChild(wrap);
	} else {
		sec.appendChild(ctxEl("div", "ctx-empty", t("chat:ctx.noTools")));
	}
	card.appendChild(sec);
}

export function renderContextSkillsSection(card: HTMLElement, data: ContextData): void {
	const skills = data.skills || [];
	const sec = ctxSection(t("chat:ctx.skillsPlugins"));
	if (data.supportsTools === false) {
		sec.appendChild(ctxEl("div", "ctx-disabled", t("chat:ctx.skillsDisabled")));
	} else if (skills.length > 0) {
		const wrap = ctxEl("div", "ctx-tool-wrap");
		skills.forEach((s) => {
			const tag = ctxEl("span", "ctx-tag");
			const dot = ctxEl("span", "ctx-tag-dot");
			const isPlugin = s.source === "plugin";
			dot.style.background = isPlugin ? "var(--accent)" : "var(--success, #4a9)";
			tag.appendChild(dot);
			tag.appendChild(document.createTextNode(s.name));
			tag.title = (isPlugin ? "[Plugin] " : "[Skill] ") + (s.description || "");
			wrap.appendChild(tag);
		});
		sec.appendChild(wrap);
	} else {
		sec.appendChild(ctxEl("div", "ctx-empty", t("chat:ctx.noSkills")));
	}
	card.appendChild(sec);
}

export function renderContextMcpSection(card: HTMLElement, data: ContextData): void {
	const servers = data.mcpServers || [];
	const sec = ctxSection(t("chat:ctx.sec.mcpTools"));
	if (data.supportsTools === false) {
		sec.appendChild(ctxEl("div", "ctx-disabled", t("chat:ctx.mcpDisabledModel")));
	} else if (data.mcpDisabled) {
		sec.appendChild(ctxEl("div", "ctx-disabled", t("chat:ctx.mcpDisabledSession")));
	} else {
		const running = servers.filter((s) => s.state === "running");
		if (running.length > 0) {
			const wrap = ctxEl("div", "ctx-tool-wrap");
			running.forEach((s) => {
				const tag = ctxEl("span", "ctx-tag");
				const dot = ctxEl("span", "ctx-tag-dot");
				dot.style.background = "var(--ok)";
				tag.appendChild(dot);
				tag.appendChild(document.createTextNode(s.name));
				tag.title = `${t("chat:ctx.toolCount", { count: s.tool_count })} \u2014 ${s.state}`;
				wrap.appendChild(tag);
			});
			sec.appendChild(wrap);
		} else {
			sec.appendChild(ctxEl("div", "ctx-empty", t("chat:ctx.noMcp")));
		}
	}
	card.appendChild(sec);
}

export function renderContextSandboxSection(card: HTMLElement, data: ContextData): void {
	const sb = data.sandbox ?? {};
	const exec = data.execution ?? {};
	const sec = ctxSection(t("chat:ctx.sec.sandbox"));
	sec.appendChild(
		ctxRow(t("chat:ctx.row.enabledRow"), sb.enabled ? t("common:status.yes") : t("common:status.no"), true),
	);
	let execLabel = exec.mode ? (exec.mode === "sandbox" ? "sandboxed" : "host") : "";
	if (execLabel && exec.promptSymbol) execLabel += ` (${exec.promptSymbol})`;
	if (execLabel) sec.appendChild(ctxRow(t("chat:ctx.commandRoute"), execLabel, true));
	for (const [label, value, mono] of [
		["Backend", sb.backend, false],
		["Mode", sb.mode, false],
		["Scope", sb.scope, false],
		[t("chat:ctx.workspaceMount"), sb.workspaceMount, false],
		["Image", sb.image, true],
		["Container", sb.containerName, false],
	] as [string, string, boolean][]) {
		if (value) sec.appendChild(ctxRow(label, value, mono));
	}
	card.appendChild(sec);
}

function compactAtLabel(tu: TokenUsageData): string {
	const threshold = tu.compactThreshold || 0;
	if (tu.compactCeiling && threshold >= tu.compactCeiling) {
		return t("chat:context.compactAtCeiling", { threshold: formatCompact(threshold) });
	}
	const window = tu.contextWindow || 0;
	const percent = formatPercent(window > 0 ? threshold / window : 0);
	return t("chat:context.compactAtWindow", { threshold: formatCompact(threshold), percent });
}

export function renderContextTokensSection(card: HTMLElement, data: ContextData): void {
	const tu = data.tokenUsage ?? {};
	const sessionInput = tu.inputTokens || 0;
	const sessionOutput = tu.outputTokens || 0;
	const sessionCacheRead = tu.cacheReadTokens || 0;
	const sessionCacheWrite = tu.cacheWriteTokens || 0;
	const sessionTotal = tu.total || 0;
	const currentInput = tu.currentInputTokens || sessionInput;
	const currentOutput = tu.currentOutputTokens || 0;
	const currentCacheRead = tu.currentCacheReadTokens || 0;
	const currentCacheWrite = tu.currentCacheWriteTokens || 0;
	const currentTotal = tu.currentTotal || currentInput + currentOutput;
	const estimatedNextInput = tu.estimatedNextInputTokens || currentInput;
	const sec = ctxSection(t("chat:ctx.tokenUsage"));
	sec.appendChild(ctxRow(t("chat:ctx.sessionInput"), formatCompact(sessionInput), true));
	sec.appendChild(ctxRow(t("chat:ctx.sessionOutput"), formatCompact(sessionOutput), true));
	if (sessionCacheRead > 0) sec.appendChild(ctxRow(t("chat:ctx.sessionCached"), formatCompact(sessionCacheRead), true));
	if (sessionCacheWrite > 0)
		sec.appendChild(ctxRow(t("chat:ctx.sessionCacheWrites"), formatCompact(sessionCacheWrite), true));
	sec.appendChild(ctxRow(t("chat:ctx.sessionTotal"), formatCompact(sessionTotal), true));
	sec.appendChild(ctxRow(t("chat:ctx.currentInput"), formatCompact(currentInput), true));
	sec.appendChild(ctxRow(t("chat:ctx.currentOutput"), formatCompact(currentOutput), true));
	if (currentCacheRead > 0) sec.appendChild(ctxRow(t("chat:ctx.currentCached"), formatCompact(currentCacheRead), true));
	if (currentCacheWrite > 0)
		sec.appendChild(ctxRow(t("chat:ctx.currentCacheWrites"), formatCompact(currentCacheWrite), true));
	sec.appendChild(ctxRow(t("chat:ctx.currentTotal"), formatCompact(currentTotal), true));
	sec.appendChild(ctxRow(t("chat:ctx.nextInput"), formatCompact(estimatedNextInput), true));
	const contextWindow = tu.contextWindow ?? 0;
	if (tu.contextWindowKnown === false) {
		sec.appendChild(ctxRow(t("chat:ctx.contextLeft"), t("common:labels.contextUnknown"), true));
	} else if (contextWindow > 0) {
		const pct = formatPercent(Math.max(0, 1 - estimatedNextInput / contextWindow));
		sec.appendChild(
			ctxRow(t("chat:ctx.contextLeft"), t("chat:ctx.pctOf", { pct, total: formatCompact(contextWindow) }), true),
		);
	}
	if (tu.compactThreshold) sec.appendChild(ctxRow(t("chat:context.compactAt"), compactAtLabel(tu), true));
	card.appendChild(sec);
}

export function renderContextPromptMemorySection(card: HTMLElement, data: ContextData): void {
	const pm = data.promptMemory || null;
	const sec = ctxSection(t("chat:ctx.promptMemory"));
	sec.appendChild(ctxRow(t("chat:ctx.row.status"), buildPromptMemorySummary(pm)));
	if (pm) {
		sec.appendChild(ctxRow(t("chat:ctx.row.mode"), formatPromptMemoryMode(pm.mode)));
		sec.appendChild(ctxRow(t("chat:ctx.row.present"), pm.present ? t("common:status.yes") : t("common:status.no")));
		sec.appendChild(ctxRow(t("chat:ctx.row.charsRow"), formatNumber(Number(pm.chars || 0)), true));
		if (pm.fileSource) sec.appendChild(ctxRow(t("chat:ctx.row.source"), formatPromptMemorySource(pm.fileSource)));
		if (pm.path) sec.appendChild(ctxRow(t("chat:ctx.row.path"), pm.path, true));
	}
	card.appendChild(sec);
}

// ── Main context card renderer ───────────────────────────────

export function renderContextCard(data: ContextData): void {
	if (!S.chatMsgBox) return;
	slashInjectStyles();
	const card = ctxEl("div", "ctx-card");
	const header = ctxEl("div", "ctx-header");
	const icon = document.createElement("span");
	icon.className = "icon icon-settings-gear";
	header.appendChild(icon);
	header.appendChild(ctxEl("span", "ctx-header-title", t("chat:ctx.title")));
	card.appendChild(header);
	if (data.supportsTools === false) {
		const warning = ctxEl("div", "ctx-warning");
		const warnIcon = document.createElement("span");
		warnIcon.className = "icon icon-warn-triangle-light";
		warning.appendChild(warnIcon);
		warning.appendChild(document.createTextNode(t("chat:ctx.chatOnly")));
		card.appendChild(warning);
	}
	if (data.breakdown) card.appendChild(renderContextGrid(data.breakdown));
	renderContextSessionSection(card, data);
	renderContextProjectSection(card, data);
	renderContextSkillsSection(card, data);
	renderContextMcpSection(card, data);
	renderContextToolsSection(card, data);
	renderContextSandboxSection(card, data);
	renderContextPromptMemorySection(card, data);
	renderContextTokensSection(card, data);
	appendNode(card);
	smartScrollToBottom();
}
