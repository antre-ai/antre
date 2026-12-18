// ── Session row parts ────────────────────────────────────────
//
// The state slot left of a sidebar row's title, what replaces its time,
// and its second line. The decisions are in sessions/row-status.ts.

import type { VNode } from "preact";
import { t } from "../i18n";
import { branchFacts, type ChildCounts, type PrTone, prTone, type SlotKind, toolText } from "../sessions/row-status";
import type { RowGit, RowPullRequest, SessionRowState } from "../stores/session-row-store";

const SLOT_LABEL_KEYS: Record<SlotKind, string> = {
	approval: "sessions:row.awaitingApproval",
	quotaWait: "sessions:row.quotaWait",
	error: "sessions:row.failedSlot",
	running: "sessions:row.running",
	unread: "sessions:row.unread",
};

interface StateSlotProps {
	kind: SlotKind | null;
	sessionKey: string;
	/** Replaces the state's generic label, e.g. with a reset time. */
	label?: string;
}

/** Always takes its width, so titles line up whatever the state. */
export function SessionStateSlot({ kind, sessionKey, label }: StateSlotProps): VNode {
	const text = kind ? label || t(SLOT_LABEL_KEYS[kind]) : "";
	return (
		<span className="session-slot" data-session-key={sessionKey} data-slot={kind || undefined}>
			{kind && <span className={`session-slot-mark session-slot--${kind}`} role="img" aria-label={text} title={text} />}
		</span>
	);
}

interface UnreadCountProps {
	count: number;
}

export function SessionUnreadCount({ count }: UnreadCountProps): VNode {
	const label = t("sessions:row.unreadReplies", { count });
	return (
		<span className="session-unread-count" title={label}>
			<span aria-hidden="true">{count > 99 ? "99+" : count}</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}

// ── Second line ─────────────────────────────────────────────

type ChipTone = PrTone | "approval" | "error" | "neutral";

interface ChipProps {
	tone: ChipTone;
	icon?: VNode;
	children: string;
	title?: string;
}

function Chip({ tone, icon, children, title }: ChipProps): VNode {
	return (
		<span className={`session-chip session-chip--${tone}`} title={title}>
			{icon}
			{children}
		</span>
	);
}

function Fact({ children }: { children: string }): VNode {
	return <span className="session-fact">{children}</span>;
}

const ICON = {
	width: 11,
	height: 11,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	"stroke-width": 2,
	"stroke-linecap": "round",
	"stroke-linejoin": "round",
} as const;

function PrIcon({ tone }: { tone: PrTone }): VNode {
	if (tone === "merged") {
		return (
			<svg {...ICON} aria-hidden="true">
				<circle cx="6" cy="6" r="2.5" />
				<circle cx="6" cy="18" r="2.5" />
				<circle cx="18" cy="12" r="2.5" />
				<path d="M6 8.5v7M8 7.5c2 3 5 4.5 7.5 4.5" />
			</svg>
		);
	}
	return (
		<svg {...ICON} aria-hidden="true">
			<circle cx="6" cy="6" r="2.5" />
			<circle cx="6" cy="18" r="2.5" />
			<circle cx="18" cy="18" r="2.5" />
			<path d="M6 8.5v7M18 15.5V9a3 3 0 00-3-3h-4M13 3.5L10.5 6 13 8.5" />
		</svg>
	);
}

function CheckIcon(): VNode {
	return (
		<svg {...ICON} aria-hidden="true">
			<path d="M5 12.5l4.5 4.5L19 7.5" />
		</svg>
	);
}

function CrossIcon(): VNode {
	return (
		<svg {...ICON} aria-hidden="true">
			<path d="M6 6l12 12M18 6L6 18" />
		</svg>
	);
}

function PrChips({ pr }: { pr: RowPullRequest }): VNode {
	const tone = prTone(pr);
	if (tone === "merged") {
		return (
			<Chip tone="merged" icon={<PrIcon tone="merged" />}>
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
			<Chip tone={tone} icon={<PrIcon tone={tone} />} title={title}>
				{number}
			</Chip>
			{pr.ci === "pending" && <Chip tone={tone}>{t("sessions:row.ciRunning")}</Chip>}
			{pr.ci === "success" && (
				<Chip tone={tone} icon={<CheckIcon />} title={t("sessions:row.ciPassed")}>
					{t("sessions:row.ci")}
				</Chip>
			)}
			{pr.ci === "failure" && (
				<Chip tone="blocked" icon={<CrossIcon />} title={t("sessions:row.ciFailed")}>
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
	const parts = [`\u2387 ${name}`];
	if (branch?.diff) parts.push(branch.diff);
	if (branch && branch.unpushed > 0) parts.push(t("sessions:row.unpushed", { count: branch.unpushed }));
	return <Fact>{parts.join(" \u00b7 ")}</Fact>;
}

export interface SecondLineProps {
	slot: SlotKind | null;
	row: SessionRowState;
	approvalCommand: string | null;
	worktreeBranch: string;
	children: ChildCounts | null;
	/** Rendered before the sub-session count; the toggle that opens them. */
	toggle: VNode | null;
	nextRunAtMs: number | null;
	nowMs: number;
	/** "kimi-code quota used up — resumes at 14:30" while the run is parked. */
	/** The short label, and the full sentence shown on hover. */
	quotaWait?: { label: string; title: string };
}

function formatNextRun(epochMs: number, nowMs: number): string {
	const date = new Date(epochMs);
	const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
	const start = (ms: number): number => {
		const day = new Date(ms);
		return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
	};
	const days = Math.round((start(epochMs) - start(nowMs)) / (24 * 60 * 60 * 1000));
	if (days === 0) return time;
	if (days === 1) return `${new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(1, "day")} ${time}`;
	return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

/** Nothing to say, no line: the row stays one line high. */
export function SessionSecondLine({
	slot,
	row,
	approvalCommand,
	worktreeBranch,
	children,
	toggle,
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
				{t("sessions:row.awaitingApproval")}
			</Chip>,
		);
		if (approvalCommand) parts.push(<Fact key="command">{`exec \u00b7 ${approvalCommand}`}</Fact>);
	} else if (slot === "error" && row.activity.error) {
		parts.push(
			<Chip key="error" tone="error" icon={<CrossIcon />} title={row.activity.error}>
				{t("sessions:row.failed", { reason: row.activity.error })}
			</Chip>,
		);
	} else if (row.activity.running && row.activity.tool) {
		parts.push(<Fact key="tool">{t("sessions:row.tool", { tool: toolText(row.activity.tool) })}</Fact>);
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
			<span key="children" className="session-children">
				{toggle}
				<span className="session-fact">{text}</span>
			</span>,
		);
	}
	if (parts.length === 0) return null;
	return <div className="session-line2">{parts}</div>;
}
