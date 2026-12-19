// ── Changes pane RPCs (`changes.*`) and line comments ───────

import { signal } from "@preact/signals";
import { sendRpc } from "../../../../helpers";

export type ChangeStatus = "added" | "modified" | "deleted";

export interface ChangedFile {
	path: string;
	absolutePath: string;
	status: ChangeStatus;
	additions: number;
	deletions: number;
	binary: boolean;
}

export type LineKind = "context" | "add" | "del";

export interface DiffLine {
	kind: LineKind;
	oldLine: number | null;
	newLine: number | null;
	text: string;
}

export interface Hunk {
	oldStart: number;
	newStart: number;
	lines: DiffLine[];
}

export type FileDiff =
	| { kind: "text"; path: string; status: ChangeStatus; hunks: Hunk[] }
	| { kind: "binary"; path: string; status: ChangeStatus }
	| { kind: "tooLarge"; path: string; status: ChangeStatus };

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
	const response = await sendRpc<T>(method, params);
	if (!(response.ok && response.payload)) throw new Error(response.error?.message ?? method);
	return response.payload;
}

export async function listChanges(sessionKey: string): Promise<ChangedFile[]> {
	const payload = await rpc<{ files: ChangedFile[] }>("changes.list", { sessionKey, path: "" });
	return payload.files;
}

export function fileDiff(sessionKey: string, absolutePath: string): Promise<FileDiff> {
	return rpc<FileDiff>("changes.diff", { sessionKey, path: absolutePath });
}

/** The file the Changes pane should open (from Files or a tool card). */
export const diffRequest = signal<{ sessionKey: string; absolutePath: string; nonce: number } | null>(null);

/** A line of a diff, as a comment names it. */
export interface LinePlace {
	/** Line in the new file, or in the old one for a deleted line. */
	line: number;
	side: "new" | "old";
	code: string;
}

export interface LineComment extends LinePlace {
	id: string;
	path: string;
	text: string;
}

export function placeOf(line: DiffLine): LinePlace {
	return {
		line: line.newLine ?? line.oldLine ?? 0,
		side: line.newLine === null ? "old" : "new",
		code: line.text,
	};
}

/** Says which line of one diff it is; its code is needed as well from one diff to the next. */
export function placeKey({ side, line }: LinePlace): string {
	return `${side}-${line}`;
}

export function placesOf(diff: FileDiff): LinePlace[] {
	return diff.kind === "text" ? diff.hunks.flatMap((hunk) => hunk.lines.map(placeOf)) : [];
}

/** Where a line is in a later diff of its file: the same code, the nearest to its last number. */
export function followLine(diff: FileDiff, place: LinePlace): LinePlace | null {
	const distance = (other: LinePlace) => Math.abs(other.line - place.line);
	return placesOf(diff)
		.filter((other) => other.side === place.side && other.code === place.code)
		.reduce<LinePlace | null>((best, other) => (best && distance(best) <= distance(other) ? best : other), null);
}

/** Comments not yet sent, per session. */
export const lineComments = signal<Record<string, LineComment[]>>({});

export function commentsFor(sessionKey: string): LineComment[] {
	return lineComments.value[sessionKey] ?? [];
}

export function addComment(sessionKey: string, comment: Omit<LineComment, "id">): void {
	const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	lineComments.value = { ...lineComments.value, [sessionKey]: [...commentsFor(sessionKey), { ...comment, id }] };
}

/** The file changed: its comments keep their line, which may have another number. */
export function followComments(sessionKey: string, path: string, diff: FileDiff): void {
	const comments = commentsFor(sessionKey);
	const followed = comments.map((comment) => {
		const place = comment.path === path ? followLine(diff, comment) : null;
		return place && place.line !== comment.line ? { ...comment, line: place.line } : comment;
	});
	if (followed.every((comment, index) => comment === comments[index])) return;
	lineComments.value = { ...lineComments.value, [sessionKey]: followed };
}

export function removeComment(sessionKey: string, id: string): void {
	lineComments.value = {
		...lineComments.value,
		[sessionKey]: commentsFor(sessionKey).filter((comment) => comment.id !== id),
	};
}

export function clearComments(sessionKey: string): void {
	const { [sessionKey]: _dropped, ...rest } = lineComments.value;
	lineComments.value = rest;
}

/** One message for the agent: each comment with its file, line and code. */
export function commentsMessage(
	comments: LineComment[],
	intro: string,
	lineLabel: (comment: LineComment) => string,
): string {
	const blocks = comments.map(
		(comment) => `**${comment.path}** ${lineLabel(comment)}\n> ${comment.code.trim() || " "}\n\n${comment.text.trim()}`,
	);
	return `${intro}\n\n${blocks.join("\n\n---\n\n")}`;
}
