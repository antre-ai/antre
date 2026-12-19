// ── Session git workflow RPCs (`git.*`) and shared state ────

import { signal } from "@preact/signals";
import { sendRpc } from "../../../../helpers";
import { sessionStore } from "../../../../stores/session-store";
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

/** Git answers once a push, a rebase or the agent's draft is done: far more than the 5 s a call has by default. */
const GIT_TIMEOUT_MS = 2 * 60_000;

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
	const response = await sendRpc<T>(method, params, GIT_TIMEOUT_MS);
	// What git or GitHub answered says why: the text of the error code only says that it failed.
	if (!(response.ok && response.payload))
		throw new Error(response.error?.serverMessage ?? response.error?.message ?? method);
	return response.payload;
}

/** Repository state per session; `null` when the session has no repository. */
export const gitRepos = signal<Record<string, GitRepo | null>>({});
/** Bumped on every status refresh, so open diffs reload. */
export const gitVersions = signal<Record<string, number>>({});
/** Pull request and checks per session. */
export const gitPulls = signal<Record<string, PrInfo>>({});
/** Why the last read of the pull request failed, per session. */
export const gitPullErrors = signal<Record<string, string | undefined>>({});
/** Which view the Changes pane shows, per session. */
export const changesMode = signal<Record<string, "session" | "git">>({});

export function showGit(sessionKey: string): void {
	changesMode.value = { ...changesMode.value, [sessionKey]: "git" };
}

let reads = 0;
const shownReads = new Map<string, number>();

function subjectOf(method: string, sessionKey: string): string {
	return `${method} ${sessionKey}`;
}

/** Reads of a session overlap and their answers can cross: one asked before the one on screen is not shown. */
async function read<T>(
	method: string,
	sessionKey: string,
	show: (answer: T) => void,
	fail?: (reason: string) => void,
): Promise<T> {
	reads += 1;
	const order = reads;
	const subject = subjectOf(method, sessionKey);
	const isLast = () => {
		if (order <= (shownReads.get(subject) ?? 0)) return false;
		shownReads.set(subject, order);
		return true;
	};
	try {
		const answer = await rpc<T>(method, { sessionKey });
		if (isLast()) show(answer);
		return answer;
	} catch (reason) {
		if (fail && isLast()) fail((reason as Error).message);
		throw reason;
	}
}

/** The session is on another branch: the pull request on screen, and the reads under way, are about the last one. */
function forgetPull(sessionKey: string): void {
	shownReads.set(subjectOf("git.pr", sessionKey), reads);
	const { [sessionKey]: _pull, ...pulls } = gitPulls.value;
	gitPulls.value = pulls;
	gitPullErrors.value = { ...gitPullErrors.value, [sessionKey]: undefined };
}

export async function refreshStatus(sessionKey: string): Promise<GitRepo | null> {
	const { repo } = await read<{ repo: GitRepo | null }>("git.status", sessionKey, (status) => {
		const last = gitRepos.value[sessionKey];
		if (last && (last.root !== status.repo?.root || last.branch !== status.repo?.branch)) forgetPull(sessionKey);
		gitRepos.value = { ...gitRepos.value, [sessionKey]: status.repo };
		gitVersions.value = { ...gitVersions.value, [sessionKey]: (gitVersions.value[sessionKey] ?? 0) + 1 };
	});
	return repo;
}

export function refreshPull(sessionKey: string): Promise<PrInfo> {
	return read<PrInfo>(
		"git.pr",
		sessionKey,
		(info) => {
			gitPulls.value = { ...gitPulls.value, [sessionKey]: info };
			gitPullErrors.value = { ...gitPullErrors.value, [sessionKey]: undefined };
		},
		(reason) => {
			gitPullErrors.value = { ...gitPullErrors.value, [sessionKey]: reason };
		},
	);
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

export async function archiveSession(sessionKey: string): Promise<void> {
	await rpc("sessions.patch", { key: sessionKey, archived: true });
	const session = sessionStore.getByKey(sessionKey);
	if (!session) return;
	session.archived = true;
	session.dataVersion.value += 1;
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

export function hasStaged(repo: GitRepo): boolean {
	return repo.files.some((file) => file.staged !== null);
}

export type GitStep = "commit" | "push" | "createPull" | "archive";

/** What comes next on the branch: the only button of the Git view drawn as the main one. */
export function nextStep(repo: GitRepo, info: PrInfo | undefined): GitStep | null {
	if (hasStaged(repo)) return "commit";
	const pull = info?.pr;
	const isOver = pull?.state === "merged" || pull?.state === "closed";
	// A merged branch is often deleted on the server: without new commits, pushing would only bring it back.
	const hasMore = repo.upstream ? repo.ahead > 0 : repo.head !== pull?.headSha;
	if (isOver && !hasMore) return "archive";
	if (canPush(repo)) return "push";
	if (!info || info.unavailable || pull) return null;
	return repo.upstream ? "createPull" : null;
}

export function canPush(repo: GitRepo): boolean {
	return Boolean(repo.branch) && !repo.shared && repo.hasOrigin && (!repo.upstream || repo.ahead > 0);
}
