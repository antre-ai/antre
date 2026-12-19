// ── @file mentions in the composer ──────────────────────────
//
// Typing `@` followed by part of a path lists matching files and folders
// (ending in `/`) of the session's project or worktree; picking one inserts
// `@relative/path `. The server resolves those mentions and tells the agent
// where each path is.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { FieldOptions } from "../../components/ui/FieldOptions";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import * as S from "../../state";
import { sessionStore } from "../../stores/session-store";

interface MentionState {
	/** Index of the `@` in the composer text. */
	start: number;
	query: string;
	files: string[];
}

const mentionState = signal<MentionState | null>(null);

const SEARCH_DEBOUNCE_MS = 120;
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchGeneration = 0;

/** The `@query` the caret sits in, if any: `@` at the start or after whitespace. */
export function mentionAtCaret(text: string, caret: number): { start: number; query: string } | null {
	const before = text.slice(0, caret);
	const match = /(^|\s)@([^\s@]*)$/.exec(before);
	if (!match) return null;
	return { start: caret - match[2].length - 1, query: match[2] };
}

export function closeMentions(): void {
	if (searchTimer) clearTimeout(searchTimer);
	searchTimer = null;
	searchGeneration += 1;
	mentionState.value = null;
}

function searchFiles(start: number, query: string): void {
	const session = sessionStore.activeSession.value;
	const projectId = session?.projectId;
	if (!projectId) {
		closeMentions();
		return;
	}
	if (searchTimer) clearTimeout(searchTimer);
	const generation = ++searchGeneration;
	searchTimer = setTimeout(() => {
		sendRpc<{ files?: string[] }>("projects.files", {
			projectId,
			sessionKey: session?.key,
			query,
			limit: 12,
		}).then((res) => {
			if (generation !== searchGeneration) return;
			const files = res?.ok ? res.payload?.files || [] : [];
			mentionState.value = files.length ? { start, query, files } : null;
		});
	}, SEARCH_DEBOUNCE_MS);
}

/** Call on every composer input. */
export function mentionHandleInput(): void {
	const input = S.chatInput as HTMLTextAreaElement | null;
	if (!input) return;
	const at = mentionAtCaret(input.value, input.selectionStart ?? input.value.length);
	if (!at) {
		if (mentionState.value) closeMentions();
		return;
	}
	searchFiles(at.start, at.query);
}

function insertMention(path: string): void {
	const input = S.chatInput as HTMLTextAreaElement | null;
	const state = mentionState.value;
	if (!(input && state)) return;
	const caret = input.selectionStart ?? input.value.length;
	const inserted = `@${path} `;
	input.value = input.value.slice(0, state.start) + inserted + input.value.slice(caret);
	const nextCaret = state.start + inserted.length;
	input.setSelectionRange(nextCaret, nextCaret);
	closeMentions();
	input.focus();
	input.dispatchEvent(new Event("input"));
}

interface FileMentionMenuProps {
	field: HTMLElement;
	/** The whole composer. */
	anchor: HTMLElement;
}

export function FileMentionMenu({ field, anchor }: FileMentionMenuProps): VNode | null {
	const state = mentionState.value;
	if (!state) return null;
	return (
		<FieldOptions
			data-testid="file-mentions"
			field={field}
			anchor={anchor}
			label={t("chat:a11y.files")}
			onPick={insertMention}
			onClose={closeMentions}
			options={state.files.map((path) => {
				const isFolder = path.endsWith("/");
				const slash = path.lastIndexOf("/", isFolder ? path.length - 2 : path.length);
				return {
					value: path,
					label: path.slice(slash + 1),
					suffix: slash >= 0 ? path.slice(0, slash) : undefined,
					icon: isFolder ? "folder" : "file",
				};
			})}
		/>
	);
}
