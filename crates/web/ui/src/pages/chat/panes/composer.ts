// ── Hand text from a pane to the chat composer ──────────────

import * as S from "../../../state";

/** Append `text` to the composer as its own paragraph and focus it. */
export function insertIntoComposer(text: string): void {
	const input = S.chatInput as HTMLTextAreaElement | null;
	if (!input) return;
	const current = input.value.replace(/\s+$/, "");
	input.value = current ? `${current}\n\n${text}` : text;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.focus();
	input.setSelectionRange(input.value.length, input.value.length);
}

/** A fenced block whose fence is longer than any backtick run in `body`. */
export function fenced(body: string, lang = ""): string {
	const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((run) => run.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}${lang}\n${body.replace(/\n+$/, "")}\n${fence}`;
}

export function wsUrl(path: string, params: Record<string, string | number>): string {
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]));
	return `${proto}//${location.host}${path}?${query.toString()}`;
}
