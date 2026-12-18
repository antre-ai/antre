// ── What a session row says ──────────────────────────────────
//
// Pure decisions behind the sidebar row: the state slot left of the title
// and the facts of its second line. Rendering is in SessionRow.tsx.

import type { RowActivity, RowBranch, RowPullRequest } from "../stores/session-row-store";

/**
 * The state slot, most urgent first. A new state goes in `SLOT_ORDER` and
 * gets a `.session-slot--<kind>` style; nothing else needs to know it.
 */
export type SlotKind = "approval" | "quotaWait" | "error" | "running" | "unread";

/** A quota wait goes before the error its parked run reported. */
export const SLOT_ORDER: readonly SlotKind[] = ["approval", "quotaWait", "error", "running", "unread"];

export interface SlotInput {
	awaitingApproval: boolean;
	/** The run is parked until a provider quota resets. */
	quotaWait?: boolean;
	running: boolean;
	error: string | null;
	unread: boolean;
}

export function slotKinds(input: SlotInput): SlotKind[] {
	const present: Record<SlotKind, boolean> = {
		approval: input.awaitingApproval,
		quotaWait: input.quotaWait === true,
		error: Boolean(input.error) && !input.running,
		running: input.running,
		unread: input.unread,
	};
	return SLOT_ORDER.filter((kind) => present[kind]);
}

export function rowSlot(input: SlotInput): SlotKind | null {
	return slotKinds(input)[0] ?? null;
}

/** Where a pull request stands, as its chip's colour says it. */
export type PrTone = "running" | "ready" | "blocked" | "merged" | "closed";

export function prTone(pr: RowPullRequest): PrTone {
	if (pr.state === "merged") return "merged";
	if (pr.state === "closed") return "closed";
	if (pr.ci === "failure" || pr.review === "changesRequested") return "blocked";
	if (pr.state === "open" && pr.ci === "success" && pr.review === "approved") return "ready";
	return "running";
}

/** "exec · cargo test", or the tool's name alone. */
export function toolText(tool: RowActivity["tool"]): string {
	if (!tool) return "";
	return tool.detail ? `${tool.name} \u00b7 ${tool.detail}` : tool.name;
}

export interface BranchFacts {
	name: string;
	/** "+412 −380", empty when the branch changes nothing yet. */
	diff: string;
	unpushed: number;
}

export function branchFacts(branch: RowBranch): BranchFacts {
	const changed = branch.added > 0 || branch.removed > 0;
	return {
		name: branch.name,
		diff: changed ? `+${branch.added} \u2212${branch.removed}` : "",
		unpushed: branch.unpushed,
	};
}

export interface ChildCounts {
	total: number;
	running: number;
}

/** Sub-sessions under a row, and how many of them run now. */
export function childCounts<T>(descendants: T[], isRunning: (child: T) => boolean): ChildCounts {
	return { total: descendants.length, running: descendants.filter(isRunning).length };
}
