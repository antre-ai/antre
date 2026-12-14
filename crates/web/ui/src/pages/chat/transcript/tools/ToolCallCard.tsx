// ── Collapsible tool call card and groups ───────────────────

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { contextMenuTrigger } from "../../../../components/ContextMenu";
import { t } from "../../../../i18n";
import { navigate } from "../../../../router";
import type { ToolResult } from "../../../../types/ws-events";
import { appendToolResult } from "../../../../ws/tool-helpers";
import { ReasoningBlock, UsageFooter } from "../Messages";
import { toolCardMenu } from "../message-menu";
import type { ToolItem } from "../model";
import { type ToolActivity, toolActivity, toolView } from "./registry";
import { isRecord, num, OutputBlock, str } from "./shared";

const VALIDATION_ERROR_MARKERS = ["missing field", "missing required", "missing 'action'", "missing 'url'"];

/** A failed call whose arguments were malformed: the model retries it, so it is shown muted. */
export function isValidationError(item: ToolItem): boolean {
	if (item.status !== "error" || !item.error) return false;
	const detail = item.error.toLowerCase();
	return VALIDATION_ERROR_MARKERS.some((marker) => detail.includes(marker));
}

function stateClass(item: ToolItem): string {
	switch (item.status) {
		case "running":
			return "running";
		case "ok":
			return "exec-ok";
		case "cancelled":
			return "exec-cancelled";
		case "retry":
			return "exec-retry";
		default:
			return isValidationError(item) ? "exec-retry" : "exec-err";
	}
}

export function formatElapsed(ms: number): string {
	if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
	const secs = ms / 1000;
	if (secs < 60) return `${secs < 10 ? secs.toFixed(1) : Math.round(secs)}s`;
	const mins = Math.floor(secs / 60);
	return `${mins}m ${Math.round(secs % 60)}s`;
}

/** Re-render every `intervalMs` while `active`, for live elapsed time. */
function useTicker(active: boolean, intervalMs = 500): number {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => setNow(Date.now()), intervalMs);
		return () => clearInterval(timer);
	}, [active, intervalMs]);
	return now;
}

function elapsedLabel(item: ToolItem, now: number): string {
	if (!item.startedAt) return "";
	const end = item.endedAt ?? (item.status === "running" ? now : undefined);
	return end === undefined ? "" : formatElapsed(end - item.startedAt);
}

/** stdout and stderr, each with its own copy button, and a non-zero exit code. */
function TextResult({ item }: { item: ToolItem }) {
	if (item.status !== "ok" || !isRecord(item.result)) return null;
	const stdout = str(item.result.stdout).replace(/\n+$/, "");
	const stderr = str(item.result.stderr).replace(/\n+$/, "");
	const exit = num(item.result.exit_code);
	return (
		<>
			<OutputBlock text={stdout} />
			<OutputBlock text={stderr} className="exec-stderr" />
			{exit !== null && exit !== 0 ? <div className="exec-exit">{`exit ${exit}`}</div> : null}
		</>
	);
}

/** Deliverables (screenshots, documents, maps), shown under the row even when it is folded. */
function MediaResult({ item, sessionKey }: { item: ToolItem; sessionKey: string }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.textContent = "";
		if (item.status === "ok" && isRecord(item.result))
			appendToolResult(el, item.result as ToolResult, sessionKey, "media");
	}, [item.result, item.status, sessionKey]);
	return <div ref={ref} className="contents" />;
}

function SkillHint({ name }: { name: string }) {
	return (
		<div className="skill-hint">
			{name === "create_skill" ? t("chat:tools.skillCreated") : t("chat:tools.skillUpdated")}
			<a
				href="/skills"
				onClick={(e) => {
					e.preventDefault();
					navigate("/skills");
				}}
			>
				{t("chat:tools.personalSkills")}
			</a>
		</div>
	);
}

interface ToolCallCardProps {
	item: ToolItem;
	sessionKey: string;
}

export function ToolCallCard({ item, sessionKey }: ToolCallCardProps) {
	const view = toolView(item);
	const state = stateClass(item);
	const running = item.status === "running";
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? view.openByDefault === true;
	const now = useTicker(running);
	const elapsed = running ? elapsedLabel(item, now) : "";
	const bodyId = `${item.id}-body`;
	return (
		<>
			<ReasoningBlock text={item.reasoning} durationMs={item.reasoningMs} />
			<div
				className={`msg exec-card tool-card ${state}${expanded ? " expanded" : ""}`}
				id={item.id}
				{...contextMenuTrigger(() => toolCardMenu(item))}
				data-tool-name={item.name}
				data-tool-state={item.status}
				data-history-index={item.historyIndex}
			>
				<button
					type="button"
					className="tool-card-header"
					aria-expanded={expanded}
					aria-controls={bodyId}
					onClick={() => setOpen(!expanded)}
				>
					{view.label ? (
						<span className="tool-card-label" title={view.target || view.label}>
							{view.label}
						</span>
					) : (
						<>
							<span className="tool-card-verb">{view.verb}</span>
							{view.target ? (
								<span className="tool-card-target" title={view.target}>
									{view.target}
								</span>
							) : null}
						</>
					)}
					<span className="an-i an-i-chevron-right an-i--sm tool-card-chevron" aria-hidden="true" />
					{running || elapsed ? (
						<span className="tool-card-meta">
							{running ? <span className="exec-status">{t("chat:tools.running")}</span> : null}
							{elapsed ? <span className="tool-card-elapsed">{elapsed}</span> : null}
						</span>
					) : null}
				</button>
				<div className="tool-card-body" id={bodyId} hidden={!expanded}>
					{view.badge ? <div className="tool-card-badge">{view.badge}</div> : null}
					{view.body}
					<TextResult item={item} />
					{item.status === "error" && item.error ? (
						<div className={isValidationError(item) ? "exec-retry-detail" : "exec-error-detail"}>{item.error}</div>
					) : null}
				</div>
				<div className="tool-card-media">
					<MediaResult item={item} sessionKey={sessionKey} />
				</div>
				{item.status === "cancelled" ? <div className="exec-cancelled-detail">{t("chat:tools.cancelled")}</div> : null}
				{item.status === "ok" && (item.name === "create_skill" || item.name === "update_skill") ? (
					<SkillHint name={item.name} />
				) : null}
				{item.turnFooter ? <UsageFooter {...item.turnFooter} showTime={true} /> : null}
			</div>
		</>
	);
}

/** "Ran 4 commands, Sent a message to the agent", in the order the calls ran. */
function groupSummary(items: ToolItem[]): string {
	const counts = new Map<ToolActivity, number>();
	for (const item of items) {
		const activity = toolActivity(item);
		counts.set(activity, (counts.get(activity) || 0) + 1);
	}
	return [...counts.entries()].map(([activity, count]) => t(`chat:tools.done_${activity}`, { count })).join(", ");
}

interface ToolGroupProps {
	items: ToolItem[];
	sessionKey: string;
}

/** Consecutive tool calls with no text between them, folded into one line. */
export function ToolGroup({ items, sessionKey }: ToolGroupProps) {
	const running = items.some((item) => item.status === "running");
	const failed = items.some((item) => item.status === "error" && !isValidationError(item));
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? (running || failed);
	const startedAt = items.find((item) => item.startedAt)?.startedAt;
	const now = useTicker(running);
	const elapsed = running && startedAt ? formatElapsed(now - startedAt) : "";
	return (
		<div
			className={`tool-group${expanded ? " expanded" : ""}${running ? " running" : ""}`}
			data-tool-count={items.length}
		>
			<button type="button" className="tool-group-header" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
				<span className="tool-group-summary">{groupSummary(items)}</span>
				{running ? <span className="exec-status">{t("chat:tools.running")}</span> : null}
				{elapsed ? <span className="tool-card-elapsed">{elapsed}</span> : null}
				<span className="an-i an-i-chevron-down an-i--sm tool-group-chevron" aria-hidden="true" />
			</button>
			<div className="tool-group-body" hidden={!expanded}>
				{items.map((item) => (
					<ToolCallCard key={item.id} item={item} sessionKey={sessionKey} />
				))}
			</div>
		</div>
	);
}
