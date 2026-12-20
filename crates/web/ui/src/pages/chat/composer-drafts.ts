// ── Composer drafts, per session, kept across page loads ────
//
// What is typed in the composer is saved in localStorage under the session
// it was typed in, so closing the tab or switching sessions loses nothing.

import { effect } from "@preact/signals";
import { sessionStore } from "../../stores/session-store";

const STORAGE_KEY = "antre-composer-drafts";
const SAVE_DELAY_MS = 300;
const MAX_DRAFTS = 50;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface Draft {
	text: string;
	savedAt: number;
}

type Drafts = Record<string, Draft>;

function isDraft(value: unknown): value is Draft {
	if (!value || typeof value !== "object") return false;
	const record = value as Record<string, unknown>;
	return typeof record.text === "string" && typeof record.savedAt === "number";
}

function readDrafts(): Drafts {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
		if (!parsed || typeof parsed !== "object") return {};
		return Object.fromEntries(Object.entries(parsed).filter(([, draft]) => isDraft(draft))) as Drafts;
	} catch {
		return {};
	}
}

/** Keep the newest drafts, none older than a month. */
function prune(drafts: Drafts, now: number): Drafts {
	const kept = Object.entries(drafts)
		.filter(([, draft]) => now - draft.savedAt < MAX_AGE_MS)
		.sort(([, a], [, b]) => b.savedAt - a.savedAt)
		.slice(0, MAX_DRAFTS);
	return Object.fromEntries(kept);
}

function writeDrafts(drafts: Drafts): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
	} catch {
		// Storage full or disabled: the draft only lives in the page.
	}
}

export function loadDraft(sessionKey: string): string {
	return readDrafts()[sessionKey]?.text ?? "";
}

export function saveDraft(sessionKey: string, text: string): void {
	const drafts = readDrafts();
	const now = Date.now();
	if (text.trim()) drafts[sessionKey] = { text, savedAt: now };
	else delete drafts[sessionKey];
	writeDrafts(prune(drafts, now));
}

/**
 * Save the composer's text under the active session as it is typed, and
 * swap it for the next session's draft on a switch. Returns the teardown.
 */
export function bindComposerDrafts(input: HTMLTextAreaElement): () => void {
	let sessionKey = sessionStore.activeSessionKey.value;
	let timer = 0;
	const flush = () => {
		window.clearTimeout(timer);
		timer = 0;
		if (sessionKey) saveDraft(sessionKey, input.value);
	};
	const onInput = () => {
		window.clearTimeout(timer);
		timer = window.setTimeout(flush, SAVE_DELAY_MS);
	};
	const show = (text: string) => {
		input.value = text;
		input.dispatchEvent(new Event("input"));
	};
	if (sessionKey && !input.value) show(loadDraft(sessionKey));
	input.addEventListener("input", onInput);
	window.addEventListener("pagehide", flush);
	const stopWatching = effect(() => {
		const next = sessionStore.activeSessionKey.value;
		if (next === sessionKey) return;
		flush();
		sessionKey = next;
		if (next) show(loadDraft(next));
	});
	return () => {
		flush();
		stopWatching();
		input.removeEventListener("input", onInput);
		window.removeEventListener("pagehide", flush);
	};
}

/** The text left as a message or a command: forget it, but not what was typed since. */
export function forgetDraft(sessionKey: string, text: string): void {
	if (sessionKey && loadDraft(sessionKey).trim() === text) saveDraft(sessionKey, "");
}
