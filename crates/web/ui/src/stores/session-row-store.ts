// ── Session row store ────────────────────────────────────────
//
// What each sidebar row shows besides its title, kept by the gateway
// (`sessions.rows` on load, `sessions.row` events after): the agent's
// activity, unread replies, the branch or pull request, the next cron run.

import { signal } from "@preact/signals";
import { sendRpc } from "../helpers";

export type PrState = "open" | "draft" | "merged" | "closed";
export type CheckState = "pending" | "success" | "failure" | "neutral";
export type ReviewDecision = "approved" | "changesRequested";

export interface RowTool {
	name: string;
	/** The main argument, for a tool without words in the interface. */
	detail: string | null;
	/** The texts and numbers among the arguments, cut short. */
	args?: Record<string, unknown>;
}

export interface RowActivity {
	running: boolean;
	tool: RowTool | null;
	error: string | null;
}

export interface RowPullRequest {
	number: number;
	url: string;
	state: PrState;
	ci: CheckState | null;
	review: ReviewDecision | null;
	comments: number;
}

export interface RowBranch {
	name: string;
	added: number;
	removed: number;
	files: number;
	commits: number;
	unpushed: number;
	pushed: boolean;
}

export interface RowGit {
	branch: RowBranch | null;
	pr: RowPullRequest | null;
}

export interface SessionRowState {
	activity: RowActivity;
	unreadReplies: number;
	git: RowGit;
	nextRunAtMs: number | null;
}

export const IDLE: RowActivity = { running: false, tool: null, error: null };
export const EMPTY_ROW: SessionRowState = {
	activity: IDLE,
	unreadReplies: 0,
	git: { branch: null, pr: null },
	nextRunAtMs: null,
};

export const sessionRows = signal<Record<string, SessionRowState>>({});

export function rowOf(key: string): SessionRowState {
	return sessionRows.value[key] || EMPTY_ROW;
}

interface RowPayload {
	sessionKey?: string;
	activity?: Partial<RowActivity> | null;
	unreadReplies?: number | null;
	git?: Partial<RowGit> | null;
	nextRunAtMs?: number | null;
}

function normalize(payload: RowPayload, previous: SessionRowState): SessionRowState {
	const activity = payload.activity
		? {
				running: payload.activity.running === true,
				tool: payload.activity.tool || null,
				error: payload.activity.error || null,
			}
		: previous.activity;
	return {
		activity,
		unreadReplies: Math.max(0, Number(payload.unreadReplies ?? previous.unreadReplies) || 0),
		git: payload.git ? { branch: payload.git.branch || null, pr: payload.git.pr || null } : previous.git,
		nextRunAtMs: "nextRunAtMs" in payload ? payload.nextRunAtMs || null : previous.nextRunAtMs,
	};
}

function setRow(key: string, row: SessionRowState): void {
	sessionRows.value = { ...sessionRows.value, [key]: row };
}

/** `sessions.row`: one session's row changed. */
export function handleSessionRow(payload: RowPayload): void {
	const key = payload?.sessionKey;
	if (!key) return;
	setRow(key, normalize(payload, rowOf(key)));
}

/** Replace every row with the gateway's (on connect). */
export async function refreshSessionRows(): Promise<void> {
	const res = await sendRpc<{ rows?: Record<string, RowPayload> }>("sessions.rows", {});
	if (!res?.ok) return;
	const rows: Record<string, SessionRowState> = {};
	for (const [key, payload] of Object.entries(res.payload?.rows || {})) {
		rows[key] = normalize(payload, EMPTY_ROW);
	}
	sessionRows.value = rows;
}

/** The session was opened here: its replies are read. */
export function clearUnreadReplies(key: string): void {
	const row = sessionRows.value[key];
	if (!row || row.unreadReplies === 0) return;
	setRow(key, { ...row, unreadReplies: 0 });
}
