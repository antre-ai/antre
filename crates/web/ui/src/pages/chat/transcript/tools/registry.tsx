// ── Per-tool renderer registry ──────────────────────────────
//
// Each renderer turns a tool call into a one-line header (verb, target)
// and an expandable body with a badge. Live events and reloaded history
// produce the same `ToolItem`, so both go through the same renderer.

import type { ComponentChildren } from "preact";
import { ExternalLink } from "../../../../components/ui/ExternalLink";
import { Prose } from "../../../../components/ui/Prose";
import { toolCallSummary } from "../../../../helpers";
import { t } from "../../../../i18n";
import { BackgroundTaskLive, SendToBackgroundButton } from "../BackgroundTaskCard";
import { Markdown } from "../Markdown";
import type { ToolItem } from "../model";
import { McpAppView, mcpAppUri, mcpToolParts, OpenDesignButton } from "./apps";
import { collapseContext, type DiffLine, diffLines, diffStats } from "./diff";
import { arg, countLabel, isRecord, type JsonRecord, num, resultRecord, shortPath, str, truncateText } from "./shared";
import { InputBox, JsonBlock, OutputBlock, Section, ToolText } from "./ToolText";
import { TaskChecklist, tasksFromToolItem } from "./tasks";
import { knownTool } from "./tool-names";

export interface ToolView {
	verb: string;
	/** The verb is the name of a tool, not words of ours. */
	verbIsCode?: boolean;
	/** The call's own one-line description, shown in place of verb and target when set. */
	label?: string;
	/** What the call acted on: a path, a command, a URL. Rendered monospace. */
	target?: string;
	/** Short result summary shown in the header (`+12 −3`, `4 matches`). */
	badge?: ComponentChildren;
	/** Expanded content; generic stdout/screenshot/document output is added after it. */
	body?: ComponentChildren;
	/** Show the body without waiting for a click (live checklists). */
	openByDefault?: boolean;
}

type Renderer = (item: ToolItem) => ToolView;

function ToolProse({ text }: { text: string }) {
	return (
		<Prose size="sm">
			<Markdown text={text} />
		</Prose>
	);
}

// ── Edits and diffs ──────────────────────────────────────────

function diffLineText(line: DiffLine): string {
	return `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "} ${line.text}`;
}

function DiffView({ lines }: { lines: DiffLine[] }) {
	const shown = collapseContext(lines);
	return (
		<ToolText
			copyText={lines.map(diffLineText).join("\n")}
			copyLabel={t("chat:tools.copyDiff")}
			data-testid="tool-output"
		>
			<pre className="tool-diff">
				{shown.map((line, index) =>
					line === null ? (
						// biome-ignore lint/suspicious/noArrayIndexKey: gap markers have no identity.
						<span key={`gap-${index}`} className="tool-diff-gap">
							{"⋯\n"}
						</span>
					) : (
						// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
						<span key={index} className={`tool-diff-line tool-diff-${line.kind}`}>
							{`${diffLineText(line)}\n`}
						</span>
					),
				)}
			</pre>
		</ToolText>
	);
}

function DiffBadge({ added, removed }: { added: number; removed: number }) {
	return (
		<span className="tool-diff-badge">
			<span className="tool-diff-badge-add">{`+${added}`}</span>{" "}
			<span className="tool-diff-badge-del">{`−${removed}`}</span>
		</span>
	);
}

interface EditPair {
	before: string;
	after: string;
}

function editPairs(item: ToolItem): EditPair[] {
	if (item.name === "MultiEdit") {
		const edits = Array.isArray(item.args.edits) ? item.args.edits : [];
		return edits.filter(isRecord).map((edit) => ({ before: str(edit.old_string), after: str(edit.new_string) }));
	}
	if (item.name === "Write") return [{ before: "", after: str(item.args.content) }];
	return [{ before: str(item.args.old_string), after: str(item.args.new_string) }];
}

const renderEdit: Renderer = (item) => {
	const path = arg(item, "file_path", "path");
	const diffs = editPairs(item).map((pair) => diffLines(pair.before, pair.after));
	const stats = diffs.reduce(
		(acc, lines) => {
			const s = diffStats(lines);
			return { added: acc.added + s.added, removed: acc.removed + s.removed };
		},
		{ added: 0, removed: 0 },
	);
	const verb = item.name === "Write" ? t("chat:tools.verb.write") : t("chat:tools.verb.edit");
	const replaceAll = item.args.replace_all === true;
	return {
		verb,
		target: shortPath(path),
		badge: <DiffBadge added={stats.added} removed={stats.removed} />,
		body: (
			<>
				<InputBox text={path} copyLabel={t("chat:tools.copyPath")} />
				{replaceAll ? <div className="text-ink-muted">{t("chat:tools.allOccurrences")}</div> : null}
				{diffs.map((lines, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: edits are positional.
					<DiffView key={index} lines={lines} />
				))}
			</>
		),
	};
};

// ── Files and search ─────────────────────────────────────────

const renderRead: Renderer = (item) => {
	const path = arg(item, "file_path", "path");
	const res = resultRecord(item);
	const offset = num(item.args.offset);
	const limit = num(item.args.limit);
	const total = num(res?.total_lines);
	const range =
		offset || limit
			? t("chat:tools.lines", { range: `${offset ?? 1}–${(offset ?? 1) + (limit ?? 0) - (limit ? 1 : 0) || ""}` })
			: "";
	const content = str(res?.content);
	return {
		verb: t("chat:tools.verb.read"),
		target: shortPath(path) + range,
		badge: total === null ? undefined : countLabel(total, "line"),
		body: (
			<>
				<InputBox text={path} copyLabel={t("chat:tools.copyPath")} />
				<OutputBlock text={content} maxChars={8_000} copyLabel={t("chat:tools.copyContent")} />
			</>
		),
	};
};

function stringList(value: unknown): string[] {
	return Array.isArray(value)
		? value.map((entry) => (typeof entry === "string" ? entry : str(isRecord(entry) ? entry.path : ""))).filter(Boolean)
		: [];
}

const renderGlob: Renderer = (item) => {
	const res = resultRecord(item);
	const paths = stringList(res?.paths);
	const where = arg(item, "path");
	return {
		verb: t("chat:tools.verb.find"),
		target: where
			? t("chat:tools.inPath", { pattern: arg(item, "pattern"), path: shortPath(where) })
			: arg(item, "pattern"),
		badge: res ? `${countLabel(paths.length, "file")}${res.truncated ? "+" : ""}` : undefined,
		body: <OutputBlock text={paths.join("\n")} />,
	};
};

function grepLines(res: JsonRecord | null): { lines: string[]; count: number; unit: "match" | "file" } {
	if (!res) return { lines: [], count: 0, unit: "match" };
	if (Array.isArray(res.matches)) {
		const lines = res.matches.filter(isRecord).map((m) => `${str(m.path)}:${num(m.line) ?? ""}: ${str(m.match)}`);
		return { lines, count: lines.length, unit: "match" };
	}
	if (Array.isArray(res.counts)) {
		const lines = res.counts.filter(isRecord).map((c) => `${str(c.path)}: ${num(c.count) ?? 0}`);
		return { lines, count: lines.length, unit: "file" };
	}
	const files = stringList(res.files);
	return { lines: files, count: files.length, unit: "file" };
}

const renderGrep: Renderer = (item) => {
	const res = resultRecord(item);
	const { lines, count, unit } = grepLines(res);
	const where = arg(item, "path");
	return {
		verb: t("chat:tools.verb.grep"),
		target: where
			? t("chat:tools.inPath", { pattern: arg(item, "pattern"), path: shortPath(where) })
			: arg(item, "pattern"),
		badge: res ? `${countLabel(count, unit)}${res.truncated ? "+" : ""}` : undefined,
		body: <OutputBlock text={lines.join("\n")} />,
	};
};

// ── Shell ────────────────────────────────────────────────────

const renderExec: Renderer = (item) => {
	const res = resultRecord(item);
	// A background start returns at once with the task id; the command runs on.
	const taskId = str(res?.task_id);
	const command = arg(item, "command");
	return {
		verb: t("chat:tools.verb.run"),
		label: arg(item, "description") || undefined,
		target: command ? toolCallSummary("exec", item.args as Parameters<typeof toolCallSummary>[1]) : undefined,
		// Open while running too, for its send-to-background button.
		openByDefault: taskId || item.status === "running" ? true : undefined,
		body: (
			<>
				<InputBox text={command} prompt="$" copyLabel={t("chat:menu.copyCommand")} />
				{taskId ? <BackgroundTaskLive taskId={taskId} /> : null}
				{!taskId && item.status === "running" ? <SendToBackgroundButton toolCallId={item.toolCallId} /> : null}
			</>
		),
	};
};

// ── Web and browser ──────────────────────────────────────────

const renderWebFetch: Renderer = (item) => {
	const res = resultRecord(item);
	const content = str(res?.content);
	return {
		verb: t("chat:tools.verb.fetch"),
		target: arg(item, "url") || str(res?.url),
		badge: res?.truncated ? t("chat:tools.truncated") : undefined,
		body: <OutputBlock text={content} maxChars={6_000} />,
	};
};

interface SearchSource {
	title: string;
	url: string;
	description: string;
	cited: boolean;
}

/** Sources of any backend: `results` objects, or Perplexity's `citations` URLs. */
function searchSources(res: JsonRecord | null): SearchSource[] {
	const results = Array.isArray(res?.results) ? res.results.filter(isRecord) : [];
	if (results.length > 0) {
		return results.map((r) => ({
			title: str(r.title),
			url: str(r.url) || str(r.link),
			description: str(r.description) || str(r.snippet),
			cited: r.cited === true,
		}));
	}
	const citations = Array.isArray(res?.citations) ? res.citations : [];
	return citations
		.filter((url): url is string => typeof url === "string")
		.map((url) => ({ title: "", url, description: "", cited: true }));
}

function SourceList({ sources }: { sources: SearchSource[] }) {
	return (
		<ul className="tool-link-list">
			{sources.map((source, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: results are positional.
				<li key={index} className={source.cited ? undefined : "text-ink-muted"}>
					{/^https?:/i.test(source.url) ? (
						<ExternalLink href={source.url}>{source.title || source.url}</ExternalLink>
					) : (
						<span>{source.title || source.url}</span>
					)}
					{source.description ? (
						<div className="text-ink-muted">{truncateText(source.description, 240).text}</div>
					) : null}
				</li>
			))}
		</ul>
	);
}

const renderWebSearch: Renderer = (item) => {
	const res = resultRecord(item);
	const sources = searchSources(res);
	const answer = str(res?.answer);
	const model = str(res?.model);
	if (!answer) {
		return {
			verb: t("chat:tools.verb.search"),
			target: arg(item, "query"),
			badge: res ? countLabel(sources.length, "result") : undefined,
			body: sources.length > 0 ? <SourceList sources={sources} /> : null,
		};
	}
	return {
		verb: t("chat:tools.verb.search"),
		target: arg(item, "query"),
		badge: countLabel(sources.length, "source"),
		body: (
			<>
				<Section label={model ? `${t("chat:tools.answer")} · ${model}` : t("chat:tools.answer")}>
					<ToolProse text={answer} />
				</Section>
				{sources.length > 0 ? (
					<Section label={t("chat:tools.sources")}>
						<SourceList sources={sources} />
					</Section>
				) : null}
			</>
		),
	};
};

const renderBrowser: Renderer = (item) => {
	const known = knownTool(item);
	return {
		verb: known ? t(known.verbKey) : t("chat:tools.browser", { action: arg(item, "action") }).trim(),
		target: known ? known.target : arg(item, "url", "selector", "text"),
		body: null,
	};
};

// ── Agents and tasks ─────────────────────────────────────────

const renderSpawnAgent: Renderer = (item) => {
	const res = resultRecord(item);
	const task = arg(item, "task");
	const status = str(res?.status);
	const output = str(res?.result) || str(res?.output) || str(res?.text);
	return {
		verb: t("chat:tools.verb.subAgent"),
		target: truncateText(task.split("\n")[0] || "", 90).text,
		badge: status || (str(res?.model) ? str(res?.model) : undefined),
		body: (
			<>
				{task ? (
					<Section label={t("chat:tools.task")}>
						<ToolProse text={task} />
					</Section>
				) : null}
				{arg(item, "context") ? (
					<Section label={t("chat:tools.context")}>
						<ToolProse text={arg(item, "context")} />
					</Section>
				) : null}
				{output ? (
					<Section label={t("chat:tools.result")}>
						<ToolProse text={output} />
					</Section>
				) : res ? (
					<JsonBlock value={res} />
				) : null}
			</>
		),
	};
};

const renderTaskList: Renderer = (item) => {
	const tasks = tasksFromToolItem(item);
	const action = arg(item, "action");
	const subject = arg(item, "subject");
	return {
		verb:
			action === "create"
				? t("chat:tools.addedTask")
				: action === "update"
					? t("chat:tools.updatedTask")
					: t("chat:tools.tasks"),
		target: subject || (tasks.length ? countLabel(tasks.length, "task") : action),
		badge: arg(item, "status") || undefined,
		body: tasks.length ? <TaskChecklist tasks={tasks} /> : <JsonBlock value={item.result} />,
	};
};

// ── MCP and fallback ─────────────────────────────────────────

const renderMcp: Renderer = (item) => {
	const parts = mcpToolParts(item.name);
	const server = parts?.server ?? "";
	const tool = parts?.tool ?? item.name;
	const appUri = item.status === "ok" ? mcpAppUri(item) : null;
	return {
		verb: tool,
		verbIsCode: true,
		target: server ? t("chat:tools.via", { server }) : undefined,
		openByDefault: appUri !== null,
		body: (
			<>
				{appUri ? <McpAppView item={item} uri={appUri} /> : null}
				<Section label={t("chat:tools.arguments")}>
					<JsonBlock value={item.args} copyLabel={t("chat:menu.copyArgs")} />
				</Section>
				{item.result === undefined ? null : (
					<Section label={t("chat:tools.result")}>
						<JsonBlock value={item.result} />
					</Section>
				)}
			</>
		),
	};
};

/** Keys the generic stdout/screenshot/document output already shows. */
const GENERIC_RESULT_KEYS = new Set([
	"stdout",
	"stderr",
	"exit_code",
	"screenshot",
	"screenshot_scale",
	"document_ref",
	"filename",
	"mime_type",
	"size_bytes",
	"points",
	"label",
	"map_links",
]);

const renderDefault: Renderer = (item) => {
	const res = resultRecord(item);
	const extraResult = res && Object.keys(res).some((key) => !GENERIC_RESULT_KEYS.has(key));
	const hasArgs = Object.keys(item.args).some((key) => !key.startsWith("_"));
	const known = knownTool(item);
	return {
		verb: known ? t(known.verbKey) : item.name,
		verbIsCode: !known,
		target: known
			? known.target
			: toolCallSummary(item.name, item.args as Parameters<typeof toolCallSummary>[1], item.executionMode)
					.replace(item.name, "")
					.trim(),
		body: (
			<>
				{known ? <code className="tool-card-name">{item.name}</code> : null}
				{hasArgs ? (
					<Section label={t("chat:tools.arguments")}>
						<JsonBlock value={item.args} copyLabel={t("chat:menu.copyArgs")} />
					</Section>
				) : null}
				{extraResult ? (
					<Section label={t("chat:tools.result")}>
						<JsonBlock value={res} />
					</Section>
				) : null}
			</>
		),
	};
};

// ── Design canvas ────────────────────────────────────────────

function designIdOf(item: ToolItem): string {
	const res = resultRecord(item);
	return str(res?.design_id) || arg(item, "design_id");
}

function renderDesign(verbKey: string): Renderer {
	return (item) => {
		const res = resultRecord(item);
		const designId = designIdOf(item);
		const version = num(res?.version);
		return {
			verb: t(verbKey),
			target: str(res?.title) || arg(item, "title") || (designId ? designId.slice(0, 8) : undefined),
			badge: version ? `v${version}` : undefined,
			// Created and opened designs get an artifact card after the call instead.
			body:
				designId && item.status === "ok" && item.name === "design_screenshot" ? (
					<OpenDesignButton designId={designId} />
				) : undefined,
		};
	};
}

const RENDERERS: Record<string, Renderer> = {
	design_create: renderDesign("canvas:createdDesign"),
	design_open: renderDesign("canvas:openedDesign"),
	design_screenshot: renderDesign("canvas:designScreenshot"),
	exec: renderExec,
	Read: renderRead,
	Write: renderEdit,
	Edit: renderEdit,
	MultiEdit: renderEdit,
	Glob: renderGlob,
	Grep: renderGrep,
	web_fetch: renderWebFetch,
	firecrawl_scrape: renderWebFetch,
	web_search: renderWebSearch,
	browser: renderBrowser,
	spawn_agent: renderSpawnAgent,
	task_list: renderTaskList,
};

export function toolView(item: ToolItem): ToolView {
	const renderer = RENDERERS[item.name] || (item.name.startsWith("mcp__") ? renderMcp : renderDefault);
	return renderer(item);
}

/** What a tool does, in the words of its card. */
export function toolVerb(name: string): string {
	return toolView({ kind: "tool", id: "", toolCallId: "", name, args: {}, status: "ok" }).verb;
}

/** What a call did, for the past-tense summary line of a group of calls. */
export type ToolActivity = "command" | "read" | "edit" | "search" | "fetch" | "message" | "mcp" | "tool";

export function toolActivity(item: ToolItem): ToolActivity {
	switch (item.name) {
		case "exec":
			return "command";
		case "Read":
			return "read";
		case "Write":
		case "Edit":
		case "MultiEdit":
			return "edit";
		case "Glob":
		case "Grep":
		case "web_search":
			return "search";
		case "web_fetch":
		case "firecrawl_scrape":
			return "fetch";
		case "sessions_send":
		case "spawn_agent":
			return "message";
		default:
			return item.name.startsWith("mcp__") ? "mcp" : "tool";
	}
}
