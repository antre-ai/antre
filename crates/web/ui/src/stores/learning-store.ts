// ── Learned changes: types, RPC wrappers and the review nudge ─

import { signal } from "@preact/signals";
import { onEvent } from "../events";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { navigate } from "../router";
import { settingsPath } from "../routes";
import { connected } from "../signals";
import type { RpcResponse } from "../types/rpc";
import { showToast } from "../ui";

export type LearningTarget = { kind: "skill"; name: string; file: string } | { kind: "memory"; file: string };

export type LearningChange =
	| { op: "create"; content: string }
	| { op: "replace"; old: string; new: string }
	| { op: "append"; text: string }
	| { op: "rewrite"; content: string }
	| { op: "archive" };

export type LearningOrigin = { kind: "review"; session_key: string } | { kind: "curator" } | { kind: "consolidation" };

export interface LearningProposal {
	id: string;
	created_at: string;
	origin: LearningOrigin;
	target: LearningTarget;
	change: LearningChange;
	reason: string;
	base_sha256?: string | null;
	group?: string;
}

export interface PendingView {
	proposal: LearningProposal;
	stale: boolean;
	diff: string;
	problem: string | null;
}

export type LedgerActor = "review" | "curator" | "user";
export type LedgerAction = "create" | "replace" | "append" | "rewrite" | "archive" | "rollback";

export interface LedgerEntry {
	id: string;
	at: string;
	actor: LedgerActor;
	action: LedgerAction;
	target: LearningTarget;
	before: string | null;
	after: string | null;
	archived_to?: string;
	proposal_id?: string;
	approved: boolean;
	reason: string;
	reverts?: string;
}

export interface LedgerView {
	entry: LedgerEntry;
	reverted_by: string | null;
}

export interface LearningStatus {
	enabled: boolean;
	write_approval: boolean;
	review_enabled: boolean;
	curator_enabled: boolean;
	pending: number;
	ledger_entries: number;
	last_curator_run: string | null;
	stale_skills: string[];
	pinned_skills: string[];
	locked_skills: string[];
}

export interface LearningReviewConfig {
	enabled: boolean;
	every_user_turns: number;
	every_tool_calls: number;
	max_changes: number;
	skills: boolean;
	memory: boolean;
}

export interface LearningCuratorConfig {
	enabled: boolean;
	interval_hours: number;
	min_idle_hours: number;
	stale_after_days: number;
	archive_after_days: number;
	consolidate: boolean;
}

export interface LearningConfig {
	enabled: boolean;
	write_approval: boolean;
	model: string | null;
	review: LearningReviewConfig;
	curator: LearningCuratorConfig;
}

export interface LearningConfigView {
	config: LearningConfig;
	restartRequired: boolean;
}

/** Pending changes, or `null` before the first status arrives. */
export const learningPendingCount = signal<number | null>(null);
/** Bumped on every `learning` event so open views reload. */
export const learningRevision = signal(0);

export class LearningRpcError extends Error {}

/** Views mount before the WebSocket is up on a direct page load. */
function whenConnected(): Promise<void> {
	if (connected.value) return Promise.resolve();
	return new Promise((resolve) => {
		const stop = connected.subscribe((isConnected) => {
			if (!isConnected) return;
			queueMicrotask(() => stop());
			resolve();
		});
	});
}

async function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
	await whenConnected();
	const res = (await sendRpc(method, params)) as RpcResponse<T>;
	if (!res?.ok) {
		// The guard's reasons only exist in the server message.
		const message = res?.error?.serverMessage || res?.error?.message || t("learning:errors.generic");
		throw new LearningRpcError(message);
	}
	return res.payload as T;
}

export const learningApi = {
	status: () => call<LearningStatus>("learning.status"),
	pending: () => call<{ pending: PendingView[] }>("learning.pending.list").then((res) => res.pending),
	approve: (id: string) => call<{ entry: LedgerEntry }>("learning.pending.approve", { id }),
	reject: (id: string, note?: string) => call("learning.pending.reject", note ? { id, note } : { id }),
	revise: (id: string, text: string) => call<PendingView>("learning.pending.update", { id, text }),
	ledger: (skill?: string) =>
		call<{ entries: LedgerView[] }>("learning.ledger.list", skill ? { skill, limit: 200 } : { limit: 200 }).then(
			(res) => res.entries,
		),
	ledgerDiff: (id: string) => call<{ diff: string }>("learning.ledger.diff", { id }).then((res) => res.diff),
	rollback: (id: string, reason: string) => call<{ entry: LedgerEntry }>("learning.ledger.rollback", { id, reason }),
	setSkill: (name: string, flags: { pinned?: boolean; locked?: boolean }) =>
		call("learning.skill.set", { name, ...flags }),
	config: () => call<LearningConfigView>("learning.config.get"),
	saveConfig: (config: Partial<LearningConfig>) => call<LearningConfigView>("learning.config.update", { config }),
};

/** `skill-name · SKILL.md` or `MEMORY.md`. */
export function targetLabel(target: LearningTarget): string {
	return target.kind === "skill" ? `${target.name} · ${target.file}` : target.file;
}

/** The text a change adds, which is what a person may edit. */
export function addedText(change: LearningChange): string | null {
	switch (change.op) {
		case "create":
		case "rewrite":
			return change.content;
		case "replace":
			return change.new;
		case "append":
			return change.text;
		case "archive":
			return null;
	}
}

function onLearningPage(): boolean {
	return window.location.pathname.startsWith(settingsPath("learning"));
}

export async function refreshLearningStatus(): Promise<void> {
	let status: LearningStatus;
	try {
		status = await learningApi.status();
	} catch {
		return;
	}
	const previous = learningPendingCount.value;
	learningPendingCount.value = status.pending;
	if (previous === null || status.pending <= previous || onLearningPage()) return;
	showToast(t("learning:notify.awaiting", { count: status.pending }), "info", {
		durationMs: 8000,
		action: { label: t("learning:notify.review"), onClick: () => navigate(settingsPath("learning")) },
	});
}

let started = false;

/** Listen for learning events once; call after the WebSocket subscribes. */
export function startLearningNotifications(): void {
	void refreshLearningStatus();
	if (started) return;
	started = true;
	onEvent("learning", () => {
		learningRevision.value++;
		void refreshLearningStatus();
	});
}
