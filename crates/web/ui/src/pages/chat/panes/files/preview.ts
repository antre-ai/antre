// ── How the Files pane shows a file, and requests to show one ─
//
// No imports beyond signals: the chat's document cards use it too.

import { signal } from "@preact/signals";

export type PreviewKind = "image" | "pdf" | "video" | "audio" | "markdown" | "html" | "text";

const BY_EXTENSION: Record<string, PreviewKind> = {
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	avif: "image",
	bmp: "image",
	ico: "image",
	pdf: "pdf",
	mp4: "video",
	m4v: "video",
	webm: "video",
	mov: "video",
	mp3: "audio",
	m4a: "audio",
	wav: "audio",
	ogg: "audio",
	oga: "audio",
	opus: "audio",
	flac: "audio",
	md: "markdown",
	markdown: "markdown",
	html: "html",
	htm: "html",
};

/** Extensions of text files worth reading in the pane. */
const TEXT_EXTENSIONS = new Set(
	(
		"txt log csv tsv json jsonl yaml yml toml ini cfg conf xml svg css scss js mjs cjs ts tsx jsx " +
		"rs py rb go java kt swift c h cc cpp hpp cs php sh bash zsh fish sql nix lua r pl diff patch env"
	).split(" "),
);

function extensionOf(name: string): string {
	const base = name.split("/").pop() ?? name;
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function kindOfMime(mimeType: string): PreviewKind | null {
	const mime = mimeType.toLowerCase().split(";")[0].trim();
	// SVG can carry scripts: it is shown as source, never rendered.
	if (mime === "image/svg+xml") return "text";
	if (mime.startsWith("image/")) return "image";
	if (mime === "application/pdf") return "pdf";
	if (mime.startsWith("video/")) return "video";
	if (mime.startsWith("audio/")) return "audio";
	if (mime === "text/markdown") return "markdown";
	if (mime === "text/html") return "html";
	if (mime.startsWith("text/") || mime === "application/json") return "text";
	return null;
}

/** How a file can be shown, or `null` when only a download makes sense. */
export function previewKind(name: string, mimeType?: string | null): PreviewKind | null {
	const extension = extensionOf(name);
	const byExtension = BY_EXTENSION[extension] ?? (TEXT_EXTENSIONS.has(extension) ? "text" : null);
	if (byExtension) return byExtension;
	return mimeType ? kindOfMime(mimeType) : null;
}

/** Media read as bytes rather than as text. */
export function isMediaKind(kind: PreviewKind): kind is "image" | "pdf" | "video" | "audio" {
	return kind === "image" || kind === "pdf" || kind === "video" || kind === "audio";
}

/** A file outside the workspace, such as a document sent in the chat. */
export interface DocumentRequest {
	sessionKey: string;
	url: string;
	name: string;
	mimeType?: string;
	nonce: number;
}

export const documentRequest = signal<DocumentRequest | null>(null);

let openFilesPane: (() => void) | null = null;

/** Set by the dock once it is mounted. */
export function setFilesPaneOpener(open: () => void): void {
	openFilesPane = open;
}

/** Show a document in the Files pane; `false` when there is no dock. */
export function openDocumentInDock(request: Omit<DocumentRequest, "nonce">): boolean {
	if (!openFilesPane) return false;
	documentRequest.value = { ...request, nonce: Date.now() };
	openFilesPane();
	return true;
}
