// ── Files pane RPCs (`workspace.*`) ─────────────────────────

import { signal } from "@preact/signals";
import { sendRpc } from "../../../../helpers";

export type EntryKind = "file" | "directory" | "other";

export interface WorkspaceEntry {
	name: string;
	path: string;
	kind: EntryKind;
	sizeBytes: number | null;
}

export interface ListResult {
	root: string | null;
	entries: WorkspaceEntry[];
}

export type FileContent =
	| { kind: "text"; path: string; text: string; sizeBytes: number }
	| { kind: "binary"; path: string; sizeBytes: number }
	| { kind: "tooLarge"; path: string; sizeBytes: number };

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
	const response = await sendRpc<T>(method, params);
	if (!(response.ok && response.payload)) throw new Error(response.error?.message ?? method);
	return response.payload;
}

export function listDirectory(sessionKey: string, path: string): Promise<ListResult> {
	return rpc<ListResult>("workspace.list", { sessionKey, path });
}

export function readFile(sessionKey: string, path: string): Promise<FileContent> {
	return rpc<FileContent>("workspace.read", { sessionKey, path });
}

/** A file another part of the chat asked the Files pane to show. */
export const revealRequest = signal<{ sessionKey: string; path: string; nonce: number } | null>(null);

/** Relative path of `absolute` inside `root`, or `null` when outside. */
export function relativeTo(root: string, absolute: string): string | null {
	const base = root.replace(/\/+$/, "");
	if (absolute === base) return "";
	return absolute.startsWith(`${base}/`) ? absolute.slice(base.length + 1) : null;
}

const LANGUAGES: Record<string, string> = {
	rs: "rust",
	ts: "typescript",
	tsx: "tsx",
	js: "javascript",
	jsx: "jsx",
	mjs: "javascript",
	cjs: "javascript",
	json: "json",
	md: "markdown",
	toml: "toml",
	yml: "yaml",
	yaml: "yaml",
	py: "python",
	rb: "ruby",
	go: "go",
	java: "java",
	kt: "kotlin",
	swift: "swift",
	c: "c",
	h: "c",
	cpp: "cpp",
	hpp: "cpp",
	cs: "csharp",
	css: "css",
	scss: "scss",
	html: "html",
	vue: "vue",
	svelte: "svelte",
	sql: "sql",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	nix: "nix",
	lua: "lua",
	php: "php",
	xml: "xml",
	dockerfile: "dockerfile",
};

/** Shiki language for a file name, or "" for plain text. */
export function languageFor(path: string): string {
	const name = path.split("/").pop()?.toLowerCase() ?? "";
	if (name === "dockerfile") return "dockerfile";
	if (name === "makefile") return "make";
	const extension = name.includes(".") ? (name.split(".").pop() ?? "") : "";
	return LANGUAGES[extension] ?? "";
}
