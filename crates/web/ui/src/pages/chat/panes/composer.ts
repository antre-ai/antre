// ── Hand text from a pane to the chat composer ──────────────

import { isPhone } from "../../../components/ui/viewport";
import * as S from "../../../state";
import { closeDock } from "./store";

function rewriteComposer(write: (current: string) => string): void {
	const input = S.chatInput as HTMLTextAreaElement | null;
	if (!input) return;
	// The dock covers the composer.
	if (isPhone()) closeDock();
	input.value = write(input.value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.focus();
	input.setSelectionRange(input.value.length, input.value.length);
}

/** Append `text` to the composer as its own paragraph and focus it. */
export function insertIntoComposer(text: string): void {
	rewriteComposer((current) => (current.trim() ? `${current.replace(/\s+$/, "")}\n\n${text}` : text));
}

/** Make a slash command of what the composer holds, for the user to complete. */
export function startCommand(command: string): void {
	rewriteComposer((current) => (current.startsWith(`${command} `) ? current : `${command} ${current.trimStart()}`));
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
