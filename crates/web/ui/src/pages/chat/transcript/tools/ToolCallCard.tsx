// ── Collapsible tool call card and groups ───────────────────

import { useEffect, useState } from "preact/hooks";
import { Button, ButtonLink } from "../../../../components/ui/Button";
import { classNames } from "../../../../components/ui/class-names";
import { Icon } from "../../../../components/ui/Icon";
import { contextMenuTrigger } from "../../../../components/ui/Menu";
import { cutTipAttributes, tipAttributes } from "../../../../components/ui/Tooltip";
import { formatDuration, joinClauses } from "../../../../format";
import { t } from "../../../../i18n";
import { isRecord } from "../../../../is-record";
import { navigate } from "../../../../router";
import type { ToolResult } from "../../../../types/ws-events";
import { ReasoningBlock } from "../Messages";
import { hasToolMedia, ToolMedia } from "../media";
import { toolCardMenu } from "../message-menu";
import type { ToolItem } from "../model";
import { UsageFooter } from "../UsageFooter";
import { type ToolActivity, type ToolView, toolActivity, toolView } from "./registry";
import { failedExit, str } from "./shared";
import { OutputBlock } from "./ToolText";

const VALIDATION_ERROR_MARKERS = ["missing field", "missing required", "missing 'action'", "missing 'url'"];

/** A failed call whose arguments were malformed: the model retries it, so it is shown muted. */
function isValidationError(item: ToolItem): boolean {
	if (item.status !== "error" || !item.error) return false;
	const detail = item.error.toLowerCase();
	return VALIDATION_ERROR_MARKERS.some((marker) => detail.includes(marker));
}

function stateClass(item: ToolItem): string | undefined {
	switch (item.status) {
		case "running":
			return "running";
		case "ok":
			return failedExit(item) ? "exec-err" : undefined;
		case "cancelled":
			return "exec-cancelled";
		case "retry":
			return "exec-retry";
		default:
			return isValidationError(item) ? "exec-retry" : "exec-err";
	}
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
	return end === undefined ? "" : formatDuration(end - item.startedAt);
}

/** stdout and stderr, each with its own copy button. */
function TextResult({ item }: { item: ToolItem }) {
	if (item.status !== "ok" || !isRecord(item.result)) return null;
	return (
		<>
			<OutputBlock text={str(item.result.stdout).replace(/\n+$/, "")} />
			<OutputBlock text={str(item.result.stderr).replace(/\n+$/, "")} tone="warn" />
		</>
	);
}

/** Deliverables (screenshots, documents, maps), shown under the row even when it is folded. */
function MediaResult({ item, sessionKey }: { item: ToolItem; sessionKey: string }) {
	if (item.status !== "ok" || !isRecord(item.result)) return null;
	const result = item.result as ToolResult;
	if (!hasToolMedia(result)) return null;
	return (
		<div className="tool-card-media">
			<ToolMedia result={result} sessionKey={sessionKey} />
		</div>
	);
}

function SkillHint({ name }: { name: string }) {
	return (
		<div className="tool-card-note">
			{name === "create_skill" ? t("chat:tools.skillCreated") : t("chat:tools.skillUpdated")}
			<ButtonLink
				variant="link"
				href="/skills"
				onClick={(event) => {
					event.preventDefault();
					navigate("/skills");
				}}
			>
				{t("chat:tools.personalSkills")}
			</ButtonLink>
		</div>
	);
}

/** Verb and target of a call, or the sentence it gave about itself. */
function CallTitle({ view }: { view: ToolView }) {
	if (view.label) {
		return (
			<span
				className="tool-card-label"
				{...(view.target ? tipAttributes(view.target, view.label) : cutTipAttributes(view.label))}
			>
				{view.label}
			</span>
		);
	}
	return (
		<>
			<span className={classNames("tool-card-verb", view.verbIsCode && "tool-card-verb--code")}>{view.verb}</span>
			{view.target ? (
				<span className="tool-card-target" {...cutTipAttributes(view.target)}>
					{view.target}
				</span>
			) : null}
		</>
	);
}

/** "running… 12s" at the end of a row. */
function RunningMark({ elapsed }: { elapsed: string }) {
	return (
		<span className="tool-running" data-testid="tool-running">
			<span>{t("chat:tools.running")}</span>
			{elapsed ? <span data-testid="tool-elapsed">{elapsed}</span> : null}
		</span>
	);
}

interface ToolCallCardProps {
	item: ToolItem;
	sessionKey: string;
	/** A row of a group, which shows the footer of the turn under itself. */
	grouped?: boolean;
}

export function ToolCallCard({ item, sessionKey, grouped = false }: ToolCallCardProps) {
	const view = toolView(item);
	const running = item.status === "running";
	const exit = failedExit(item);
	const [open, setOpen] = useState<boolean | null>(null);
	const expanded = open ?? view.openByDefault === true;
	const now = useTicker(running);
	const bodyId = `${item.id}-body`;
	return (
		<>
			<ReasoningBlock text={item.reasoning} durationMs={item.reasoningMs} />
			<div
				className={classNames("tool-card", stateClass(item))}
				id={item.id}
				{...contextMenuTrigger(() => toolCardMenu(item))}
				data-tool-name={item.name}
				data-tool-state={item.status}
				data-history-index={item.historyIndex}
			>
				<Button
					variant="ghost"
					size="sm"
					block
					aria-expanded={expanded}
					aria-controls={bodyId}
					onClick={() => setOpen(!expanded)}
					data-testid="tool-toggle"
				>
					<span className="tool-row">
						<CallTitle view={view} />
						<Icon name={expanded ? "chevron-down" : "chevron-right"} size="sm" />
						{running ? <RunningMark elapsed={elapsedLabel(item, now)} /> : null}
						{exit ? <span className="tool-failed">{t("chat:tools.exit", { code: exit })}</span> : null}
					</span>
				</Button>
				<div className="tool-card-body" id={bodyId} hidden={!expanded} data-testid="tool-body">
					{view.badge ? (
						<div className="tool-card-badge" data-testid="tool-badge">
							{view.badge}
						</div>
					) : null}
					{view.body}
					<TextResult item={item} />
					{item.status === "error" && item.error ? (
						<div className={isValidationError(item) ? "text-ink-muted" : "text-state-error"} data-testid="tool-error">
							{item.error}
						</div>
					) : null}
				</div>
				<MediaResult item={item} sessionKey={sessionKey} />
				{item.status === "cancelled" ? <div className="tool-card-note">{t("chat:tools.cancelled")}</div> : null}
				{item.status === "ok" && (item.name === "create_skill" || item.name === "update_skill") ? (
					<SkillHint name={item.name} />
				) : null}
			</div>
			{grouped ? null : <TurnFooterRow item={item} />}
		</>
	);
}

/** What the turn was made with, when it ended on this call and not on a text. */
function TurnFooterRow({ item }: { item: ToolItem | undefined }) {
	if (!item?.turnFooter) return null;
	return (
		<div className="msg-footer">
			<UsageFooter {...item.turnFooter} showTime={true} />
		</div>
	);
}

/** "Ran 4 commands, sent a message to the agent", in the order the calls ran. */
function groupSummary(items: ToolItem[]): string {
	const counts = new Map<ToolActivity, number>();
	for (const item of items) {
		const activity = toolActivity(item);
		counts.set(activity, (counts.get(activity) || 0) + 1);
	}
	const parts = [...counts.entries()].map(([activity, count]) => t(`chat:tools.done_${activity}`, { count }));
	return joinClauses(parts.map((part, index) => (index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1))));
}

interface ToolGroupProps {
	items: ToolItem[];
	sessionKey: string;
}

/**
 * Groups the reader opened or closed, under every call they held: older
 * messages prepend calls to a group, which then mounts again under a new key.
 */
const groupChoices = new Map<string, boolean>();

function groupChoice(sessionKey: string, items: ToolItem[]): boolean | null {
	for (const item of items) {
		const choice = groupChoices.get(`${sessionKey}\n${item.id}`);
		if (choice !== undefined) return choice;
	}
	return null;
}

/** Consecutive tool calls with no text between them, folded into one line. */
export function ToolGroup({ items, sessionKey }: ToolGroupProps) {
	const running = items.some((item) => item.status === "running");
	const errors = items.filter((item) => item.status === "error" && !isValidationError(item)).length;
	const failed = errors + items.filter((item) => failedExit(item) !== null).length;
	const [, setChoiceRevision] = useState(0);
	// Open while it runs; once done, the header's failed count says enough.
	const expanded = groupChoice(sessionKey, items) ?? running;
	const toggle = () => {
		for (const item of items) groupChoices.set(`${sessionKey}\n${item.id}`, !expanded);
		setChoiceRevision((revision) => revision + 1);
	};
	const startedAt = items.find((item) => item.startedAt)?.startedAt;
	const now = useTicker(running);
	return (
		<div className="tool-group" data-tool-count={items.length} data-testid="tool-group">
			<Button
				variant="ghost"
				size="sm"
				longLabel="wrap"
				className="tool-group-header"
				aria-expanded={expanded}
				onClick={toggle}
				data-testid="tool-group-toggle"
			>
				<span className="tool-row">
					<span className="tool-group-summary">{groupSummary(items)}</span>
					{failed ? <span className="tool-group-failed">{t("chat:tools.failed", { count: failed })}</span> : null}
					{running ? <RunningMark elapsed={startedAt ? formatDuration(now - startedAt) : ""} /> : null}
					<Icon name={expanded ? "chevron-down" : "chevron-right"} size="sm" />
				</span>
			</Button>
			<div className="tool-group-body" hidden={!expanded}>
				{items.map((item) => (
					<ToolCallCard key={item.id} item={item} sessionKey={sessionKey} grouped />
				))}
			</div>
			<TurnFooterRow item={items.find((item) => item.turnFooter)} />
		</div>
	);
}
