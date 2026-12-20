// ── The chapters of a whole session ─────────────────────────
//
// The transcript holds only the pages of history it has loaded, so its
// chapter dividers cover only that window. The server sends the full list of
// `mark_chapter` markers with every history page; this keeps it per session so
// the table of contents can show every chapter, loaded or not.

import { signal } from "@preact/signals";

export interface ChapterMark {
	/** Where the chapter's heading sits in the whole history. */
	index: number;
	title: string;
	summary?: string | null;
}

export const sessionChapters = signal<ReadonlyMap<string, ChapterMark[]>>(new Map());

/** Reads one chapter mark from a server payload entry, or null when it is not one. */
function toChapterMark(value: unknown): ChapterMark | null {
	if (!(value && typeof value === "object")) return null;
	const entry = value as Record<string, unknown>;
	const index = Number(entry.index);
	const title = entry.title;
	if (!Number.isInteger(index) || index < 0 || typeof title !== "string" || title === "") return null;
	const summary = typeof entry.summary === "string" ? entry.summary : null;
	return { index, title, summary };
}

export function parseChapterMarks(value: unknown): ChapterMark[] | null {
	if (!Array.isArray(value)) return null;
	return value.map(toChapterMark).filter((mark): mark is ChapterMark => mark !== null);
}

export function setSessionChapters(key: string, chapters: ChapterMark[]): void {
	if (!key) return;
	const next = new Map(sessionChapters.value);
	next.set(key, chapters);
	sessionChapters.value = next;
}

export function clearSessionChapters(key?: string): void {
	if (key === undefined) {
		if (sessionChapters.value.size > 0) sessionChapters.value = new Map();
		return;
	}
	if (!(key && sessionChapters.value.has(key))) return;
	const next = new Map(sessionChapters.value);
	next.delete(key);
	sessionChapters.value = next;
}
