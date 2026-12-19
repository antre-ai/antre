// ── @file mentions in the composer ──────────────────────────
//
// Typing `@` followed by part of a path lists matching files and folders
// (ending in `/`) of the session's project or worktree; picking one inserts
// `@relative/path `. The server resolves those mentions and tells the agent
// where each path is. In a chat without a project, `@` offers to choose one.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import type { ComboboxOption } from "../../components/ui/Combobox";
import { FieldOptions } from "../../components/ui/FieldOptions";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { projectLabel, selectProject, sessionProjectId } from "../../project-combo";
import * as S from "../../state";
import { projectStore } from "../../stores/project-store";
import { sessionStore } from "../../stores/session-store";

interface MentionState {
	/** Index of the `@` in the composer text. */
	start: number;
	/** Missing in a chat that has no project to take files from. */
	files?: string[];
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
	const projectId = session?.projectId || sessionProjectId.value;
	if (!projectId) {
		closeMentions();
		// What follows the `@` is then rather the name of somebody.
		if (!query) mentionState.value = { start };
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
			mentionState.value = res?.ok ? { start, files: res.payload?.files ?? [] } : null;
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

/** The text keeps its `@`, which then lists the files of the project. */
function chooseProject(id: string): void {
	const start = mentionState.value?.start ?? 0;
	selectProject(id);
	searchFiles(start, "");
}

function fileOption(path: string): ComboboxOption {
	const isFolder = path.endsWith("/");
	const slash = path.lastIndexOf("/", isFolder ? path.length - 2 : path.length);
	return {
		value: path,
		label: path.slice(slash + 1),
		suffix: slash >= 0 ? path.slice(0, slash) : undefined,
		icon: isFolder ? "folder" : "file",
	};
}

interface FileMentionMenuProps {
	field: HTMLElement;
	/** The whole composer. */
	anchor: HTMLElement;
}

export function FileMentionMenu({ field, anchor }: FileMentionMenuProps): VNode | null {
	const state = mentionState.value;
	if (!state) return null;
	const place = { "data-testid": "file-mentions", field, anchor, onClose: closeMentions };
	if (state.files) {
		return (
			<FieldOptions
				{...place}
				label={t("chat:a11y.files")}
				onPick={insertMention}
				status={state.files.length > 0 ? undefined : t("chat:mentions.noFile")}
				options={state.files.map(fileOption)}
			/>
		);
	}
	const projects = projectStore.projects.value;
	const label = t("chat:mentions.chooseProject");
	return (
		<FieldOptions
			{...place}
			label={label}
			// Enter sends the text, until an arrow has chosen a project.
			preselect={false}
			onPick={chooseProject}
			status={projects.length > 0 ? undefined : t("chat:mentions.needsProject")}
			options={projects.map((project) => ({
				value: project.id,
				label: projectLabel(project),
				icon: "folder",
				group: label,
			}))}
		/>
	);
}
