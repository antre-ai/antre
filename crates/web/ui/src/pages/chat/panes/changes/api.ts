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

export interface LineComment {
	id: string;
	path: string;
	/** Line in the new file, or in the old one for a deleted line. */
	line: number;
	side: "new" | "old";
	code: string;
	text: string;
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
