// ── Session row parts ────────────────────────────────────────
//
// The state slot left of a sidebar row's title, what replaces its time,
// and its second line. The decisions are in sessions/row-status.ts.

import type { VNode } from "preact";
import { formatDate, formatDay, formatTime } from "../format";
import { t } from "../i18n";
import { withReason } from "../refusal";
import {
	branchFacts,
	type ChildCounts,
	failureReason,
	type PrTone,
	prTone,
	type SlotKind,
	toolText,
} from "../sessions/row-status";
import type { RowGit, RowPullRequest, SessionRowState } from "../stores/session-row-store";
import { Badge, StatusDot, type Tone } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Icon, type IconName } from "./ui/Icon";
import { Spinner } from "./ui/Spinner";
import { tipAttributes } from "./ui/Tooltip";

const SLOT_LABEL_KEYS: Record<SlotKind, string> = {
	approval: "sessions:row.awaitingApproval",
	quotaWait: "sessions:row.quotaWait",
	error: "sessions:row.failedSlot",
	running: "sessions:row.running",
	unread: "sessions:row.unread",
};

const SLOT_DOTS: Partial<Record<SlotKind, Tone>> = { approval: "agent", error: "error", unread: "accent" };

interface StateSlotProps {
	kind: SlotKind | null;
	sessionKey: string;
	/** Replaces the state's generic label, e.g. with a reset time. */
	label?: string;
}

function SlotMark({ kind, label }: { kind: SlotKind; label: string }): VNode {
	const tone = SLOT_DOTS[kind];
	if (tone) return <StatusDot tone={tone} label={label} />;
	return (
		<span className={`session-slot--${kind}`} role="img" aria-label={label} {...tipAttributes(label, label)}>
			{kind === "running" ? <Spinner tone="agent" /> : <Icon name="clock" size="sm" />}
		</span>
	);
}

/** Always takes its width, so titles line up whatever the state. */
export function SessionStateSlot({ kind, sessionKey, label }: StateSlotProps): VNode {
	return (
		<span className="session-slot" data-session-key={sessionKey} data-slot={kind || undefined}>
			{kind && <SlotMark kind={kind} label={label || t(SLOT_LABEL_KEYS[kind])} />}
		</span>
	);
}

interface UnreadCountProps {
	count: number;
}

export function SessionUnreadCount({ count }: UnreadCountProps): VNode {
	const label = t("sessions:row.unreadReplies", { count });
	return (
		<Badge tone="accent" size="sm" className="session-unread-count" title={label}>
			<span aria-hidden="true">{count > 99 ? "99+" : count}</span>
			<span className="sr-only">{label}</span>
		</Badge>
	);
}

// ── Second line ─────────────────────────────────────────────

type ChipTone = PrTone | "approval" | "error" | "neutral";

/** A pull request on its way is work in progress, like an approval that waits. */
const CHIP_TONES: Record<ChipTone, Tone> = {
	approval: "agent",
	running: "agent",
	ready: "ok",
	blocked: "error",
	error: "error",
	merged: "info",
	closed: "neutral",
	neutral: "neutral",
};

interface ChipProps {
	tone: ChipTone;
	icon?: IconName;
	children: string;
	title?: string;
}

function Chip({ tone, icon, children, title }: ChipProps): VNode {
	return (
		<span className={`session-chip ${tone === "error" ? "session-chip--long" : ""}`} data-tone={tone}>
			<Badge size="sm" tone={CHIP_TONES[tone]} icon={icon} title={title}>
				{children}
			</Badge>
		</span>
	);
}

function Fact({ icon, children }: { icon?: IconName; children: string }): VNode {
	return (
		<>
			{icon ? <Icon name={icon} size="sm" className="text-ink-muted" /> : null}
			<span className="session-fact">{children}</span>
		</>
	);
}

function PrChips({ pr }: { pr: RowPullRequest }): VNode {
	const tone = prTone(pr);
	if (tone === "merged") {
		return (
			<Chip tone="merged" icon="branch">
				{t("sessions:row.merged", { number: pr.number })}
			</Chip>
		);
	}
	if (tone === "closed") {
		return <Chip tone="closed">{t("sessions:row.closed", { number: pr.number })}</Chip>;
	}
	const number = t("sessions:row.pr", { number: pr.number });
	const title = pr.state === "draft" ? t("sessions:row.draft") : undefined;
	return (
		<>
			<Chip tone={tone} icon="pull-request" title={title}>
				{number}
			</Chip>
			{pr.ci === "pending" && <Chip tone={tone}>{t("sessions:row.ciRunning")}</Chip>}
			{pr.ci === "success" && (
				<Chip tone={tone} icon="check" title={t("sessions:row.ciPassed")}>
					{t("sessions:row.ci")}
				</Chip>
			)}
			{pr.ci === "failure" && (
				<Chip tone="blocked" icon="x" title={t("sessions:row.ciFailed")}>
					{t("sessions:row.ci")}
				</Chip>
			)}
			{pr.review === "approved" && <Chip tone={tone}>{t("sessions:row.approved")}</Chip>}
			{pr.review === "changesRequested" && <Chip tone="blocked">{t("sessions:row.changesRequested")}</Chip>}
			{tone === "blocked" && pr.comments > 0 && (
				<Chip tone="neutral">{t("sessions:row.comments", { count: pr.comments })}</Chip>
			)}
		</>
	);
}

function GitFacts({ git, fallbackBranch }: { git: RowGit; fallbackBranch: string }): VNode | null {
	const branch = git.branch ? branchFacts(git.branch) : null;
	if (git.pr) {
		const ended = git.pr.state === "merged" || git.pr.state === "closed";
		return (
			<>
				<PrChips pr={git.pr} />
				{!ended && branch?.diff && <Fact>{branch.diff}</Fact>}
			</>
		);
	}
	const name = branch?.name || fallbackBranch;
	if (!name) return null;
	const parts = [name];
	if (branch?.diff) parts.push(branch.diff);
	if (branch && branch.unpushed > 0) parts.push(t("sessions:row.unpushed", { count: branch.unpushed }));
	return <Fact icon="branch">{parts.join(" \u00b7 ")}</Fact>;
}

export interface SecondLineProps {
	slot: SlotKind | null;
	row: SessionRowState;
	/** Null when the run waits for an answer and not for an approval. */
	approvalCommand: string | null;
	worktreeBranch: string;
	children: ChildCounts | null;
	/** Whether the sub-sessions are shown. */
	expanded: boolean;
	onToggle: (event: MouseEvent) => void;
	nextRunAtMs: number | null;
	nowMs: number;
	/** While the run is parked: the short label, and the full sentence shown on hover. */
	quotaWait?: { label: string; title: string };
}

function formatNextRun(epochMs: number, nowMs: number): string {
	const date = new Date(epochMs);
	const time = formatTime(date);
	const start = (ms: number): number => {
		const day = new Date(ms);
		return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
	};
	const days = Math.round((start(epochMs) - start(nowMs)) / (24 * 60 * 60 * 1000));
	if (days === 0) return time;
	if (days === 1) return `${formatDay(1)} ${time}`;
	return `${formatDate(date, { month: "short", day: "numeric" })} ${time}`;
}

/** Nothing to say, no line: the row stays one line high. */
export function SessionSecondLine({
	slot,
	row,
	approvalCommand,
	worktreeBranch,
	children,
	expanded,
	onToggle,
	nextRunAtMs,
	nowMs,
	quotaWait,
}: SecondLineProps): VNode | null {
	const parts: VNode[] = [];
	if (slot === "quotaWait" && quotaWait) {
		parts.push(
			<Chip key="quota" tone="approval" title={quotaWait.title}>
				{quotaWait.label}
			</Chip>,
		);
	} else if (slot === "approval") {
		parts.push(
			<Chip key="approval" tone="approval">
				{approvalCommand ? t("sessions:row.needsApproval") : t("sessions:row.awaitingAnswer")}
			</Chip>,
		);
		if (approvalCommand) parts.push(<Fact key="command">{approvalCommand}</Fact>);
	} else if (slot === "error" && row.activity.error) {
		const reason = failureReason(row.activity.error);
		parts.push(
			<Chip key="error" tone="error" icon="x" title={reason || undefined}>
				{withReason(t("sessions:row.failedSlot"), reason)}
			</Chip>,
		);
	} else if (row.activity.running && row.activity.tool) {
		parts.push(<Fact key="tool">{toolText(row.activity.tool)}</Fact>);
	}
	const git = <GitFacts key="git" git={row.git} fallbackBranch={worktreeBranch} />;
	if (row.git.pr || row.git.branch || worktreeBranch) parts.push(git);
	if (nextRunAtMs)
		parts.push(<Fact key="next">{t("sessions:row.nextRun", { when: formatNextRun(nextRunAtMs, nowMs) })}</Fact>);
	if (children && children.total > 0) {
		const text =
			children.running > 0
				? `${t("sessions:list.subSessions", { count: children.total })} \u00b7 ${t("sessions:row.childrenRunning", { count: children.running })}`
				: t("sessions:list.subSessions", { count: children.total });
		parts.push(
			<Button
				key="children"
				variant="ghost"
				size="sm"
				icon={expanded ? "chevron-down" : "chevron-right"}
				className="session-children"
				aria-expanded={expanded}
				title={expanded ? t("sessions:list.collapse") : t("sessions:list.expand")}
				onClick={onToggle}
			>
				{text}
			</Button>,
		);
	}
	if (parts.length === 0) return null;
	return <div className="session-line2">{parts}</div>;
}
