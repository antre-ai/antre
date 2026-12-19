// ── Session git workflow RPCs (`git.*`) and shared state ────

import { signal } from "@preact/signals";
import { sendRpc } from "../../../../helpers";
import type { DiffLine } from "../changes/api";

export type Change = "modified" | "added" | "deleted" | "renamed" | "copied" | "typeChanged" | "unmerged";

export interface GitFile {
	path: string;
	origPath?: string;
	staged: Change | null;
	unstaged: Change | null;
	untracked: boolean;
	conflicted: boolean;
}

export interface GitRemote {
	host: string;
	owner: string;
	repo: string;
	https: boolean;
}

export interface GitRepo {
	root: string;
	worktree: boolean;
	base: string;
	shared: boolean;
	hasOrigin: boolean;
	/** `origin` when it is on a forge. */
	remote: GitRemote | null;
	branch: string | null;
	head: string | null;
	upstream: string | null;
	ahead: number;
	behind: number;
	files: GitFile[];
}

export interface GitHunk {
	header: string;
	oldStart: number;
	newStart: number;
	lines: DiffLine[];
}

export type GitDiff =
	/** `emptyFile`: a file without content was added or deleted. */
	{ kind: "text"; hunks: GitHunk[]; emptyFile?: boolean } | { kind: "binary" } | { kind: "tooLarge" };

export type PrState = "open" | "draft" | "merged" | "closed";
export type CheckState = "pending" | "success" | "failure" | "neutral";

export interface PullRequest {
	number: number;
	url: string;
	title: string;
	state: PrState;
	base: string;
	headSha: string;
	conflicted: boolean;
}

export interface Check {
	name: string;
	state: CheckState;
	url: string | null;
}

export interface Checks {
	state: CheckState | null;
	items: Check[];
}

export type PrUnavailable = "detached" | "noRemote" | "noToken" | "noClient";

export type CommentKind = "inline" | "conversation" | "review";

export interface PrComment {
	id: number;
	kind: CommentKind;
	author: string;
	body: string;
	path: string | null;
	line: number | null;
	url: string;
	createdAt: string;
	changesRequested: boolean;
}

export type WatchStatus = "open" | "merged" | "closed";

/** The server's watch on the session's pull request. */
export interface PrWatch {
	number: number;
	url: string;
	autofix: boolean;
	status: WatchStatus;
	/** Times auto-fix woke the agent. */
	wakes: number;
}

export interface PrInfo {
	pr: PullRequest | null;
	checks: Checks | null;
	comments?: PrComment[];
	watch?: PrWatch | null;
	unavailable: PrUnavailable | null;
}

export interface Draft {
	title: string;
	body: string;
}

export type RebaseOutcome = { kind: "rebased"; onto: string } | { kind: "conflicts"; onto: string; files: string[] };

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
	const response = await sendRpc<T>(method, params);
	if (!(response.ok && response.payload)) throw new Error(response.error?.message ?? method);
	return response.payload;
}

/** Repository state per session; `null` when the session has no repository. */
export const gitRepos = signal<Record<string, GitRepo | null>>({});
/** Bumped on every status refresh, so open diffs reload. */
export const gitVersions = signal<Record<string, number>>({});
/** Pull request and checks per session. */
export const gitPulls = signal<Record<string, PrInfo>>({});
/** Which view the Changes pane shows, per session. */
export const changesMode = signal<Record<string, "session" | "git">>({});

export function showGit(sessionKey: string): void {
	changesMode.value = { ...changesMode.value, [sessionKey]: "git" };
}

export async function refreshStatus(sessionKey: string): Promise<GitRepo | null> {
	const payload = await rpc<{ repo: GitRepo | null }>("git.status", { sessionKey });
	gitRepos.value = { ...gitRepos.value, [sessionKey]: payload.repo };
	gitVersions.value = { ...gitVersions.value, [sessionKey]: (gitVersions.value[sessionKey] ?? 0) + 1 };
	return payload.repo;
}

export async function refreshPull(sessionKey: string): Promise<PrInfo> {
	const info = await rpc<PrInfo>("git.pr", { sessionKey });
	gitPulls.value = { ...gitPulls.value, [sessionKey]: info };
	return info;
}

/** Run a change, then reload the repository state (and the pull request). */
async function changing<T>(sessionKey: string, run: Promise<T>, pull = false): Promise<T> {
	const result = await run;
	await refreshStatus(sessionKey).catch(() => null);
	if (pull) await refreshPull(sessionKey).catch(() => null);
	return result;
}

export function gitDiff(sessionKey: string, path: string, staged: boolean): Promise<GitDiff> {
	return rpc<GitDiff>("git.diff", { sessionKey, path, staged });
}

export function stagePaths(sessionKey: string, paths: string[], unstage: boolean): Promise<unknown> {
	return changing(sessionKey, rpc(unstage ? "git.unstage" : "git.stage", { sessionKey, paths }));
}

export function discardPaths(sessionKey: string, paths: string[]): Promise<unknown> {
	return changing(sessionKey, rpc("git.discard", { sessionKey, paths }));
}

export function applyHunk(
	sessionKey: string,
	path: string,
	index: number,
	header: string,
	action: "stage" | "unstage",
): Promise<unknown> {
	return changing(sessionKey, rpc("git.hunk", { sessionKey, path, index, header, action }));
}

export function commit(sessionKey: string, message: string): Promise<{ sha: string; subject: string }> {
	return changing(sessionKey, rpc("git.commit", { sessionKey, message }));
}

export function draftText(sessionKey: string, kind: "commit" | "pullRequest"): Promise<Draft> {
	return rpc("git.draft", { sessionKey, kind });
}

export function push(sessionKey: string, forceWithLease: boolean): Promise<{ branch: string }> {
	return changing(sessionKey, rpc("git.push", { sessionKey, forceWithLease }), true);
}

export function rebase(sessionKey: string): Promise<RebaseOutcome> {
	return changing(sessionKey, rpc("git.rebase", { sessionKey }), true);
}

export function createPull(
	sessionKey: string,
	pull: { title: string; body: string; base: string; draft: boolean },
): Promise<PullRequest> {
	return changing(sessionKey, rpc("git.pr.create", { sessionKey, ...pull }), true);
}

export function setAutofix(sessionKey: string, enabled: boolean): Promise<PrWatch> {
	return changing(sessionKey, rpc<PrWatch>("git.pr.autofix", { sessionKey, enabled }), true);
}

export function archiveSession(sessionKey: string): Promise<unknown> {
	return rpc("sessions.patch", { key: sessionKey, archived: true });
}

export function removeWorktree(
	sessionKey: string,
	deleteBranch: boolean,
	force: boolean,
): Promise<{ branch: string | null }> {
	return changing(sessionKey, rpc("git.worktree.remove", { sessionKey, deleteBranch, force }));
}

/** A commit message in the form git expects: subject, blank line, body. */
export function commitMessage(draft: Draft): string {
	return draft.body.trim() ? `${draft.title.trim()}\n\n${draft.body.trim()}` : draft.title.trim();
}

/** Pushing replaces the remote branch only after a rebase rewrote it. */
export function needsForce(repo: GitRepo): boolean {
	return Boolean(repo.upstream) && repo.ahead > 0 && repo.behind > 0;
}

export function canPush(repo: GitRepo): boolean {
	return Boolean(repo.branch) && !repo.shared && repo.hasOrigin && (!repo.upstream || repo.ahead > 0);
}
