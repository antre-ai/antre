// ── Ctrl+R: search the prompts sent before ──────────────────
//
// Opens a search box over the composer. Typing filters the prompt history
// (newest first); Enter or a click puts the prompt in the composer, Ctrl+R
// again moves to the next older match, Escape closes.

import { signal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { OptionList } from "../../components/ui/OptionList";
import { Popover } from "../../components/ui/Popover";
import { t } from "../../i18n";
import * as S from "../../state";

const MAX_MATCHES = 20;
/** How much of a prompt every row shows, also on a phone. */
const ALWAYS_SHOWN = 40;
/** What stands before the words found further in a prompt. */
const LEAD = 20;

/** What is searched, while the search is open. */
const promptQuery = signal<string | null>(null);

/** Distinct prompts containing `query` (case-insensitive), newest first. */
export function matchingPrompts(history: readonly string[], query: string): string[] {
	const needle = query.trim().toLowerCase();
	const seen = new Set<string>();
	const matches: string[] = [];
	for (let index = history.length - 1; index >= 0 && matches.length < MAX_MATCHES; index -= 1) {
		const prompt = history[index];
		if (seen.has(prompt) || !prompt.toLowerCase().includes(needle)) continue;
		seen.add(prompt);
		matches.push(prompt);
	}
	return matches;
}

function composer(): HTMLTextAreaElement | null {
	return S.chatInput as HTMLTextAreaElement | null;
}

export function closePromptSearch(): void {
	promptQuery.value = null;
}

function applyPrompt(prompt: string): void {
	const input = composer();
	if (!input) return;
	input.value = prompt;
	input.focus();
	input.setSelectionRange(prompt.length, prompt.length);
	input.dispatchEvent(new Event("input"));
}

function isSearchKey(event: KeyboardEvent): boolean {
	return event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "r";
}

/** Call in the composer keydown handler; returns true when it opened the search. */
export function promptSearchHandleKeydown(event: KeyboardEvent): boolean {
	if (!isSearchKey(event)) return false;
	event.preventDefault();
	promptQuery.value = "";
	return true;
}

/** Ctrl+R again goes to the next older prompt, as the down arrow does. */
function onListKey(event: KeyboardEvent): void {
	if (!isSearchKey(event)) return;
	event.preventDefault();
	event.target?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
}

/** The prompt on one line, which the row cuts. It starts a few words before what was searched when that comes late. */
export function promptLine(prompt: string, query: string): string {
	const line = prompt.replace(/\s+/g, " ").trim();
	const needle = query.replace(/\s+/g, " ").trim().toLowerCase();
	const found = line.toLowerCase().indexOf(needle);
	if (found <= LEAD || found + needle.length <= ALWAYS_SHOWN) return line;
	const word = line.indexOf(" ", found - LEAD) + 1;
	return `…${line.slice(word > 0 && word <= found ? word : found)}`;
}

interface PromptOptionsProps {
	box: RefObject<HTMLDivElement | null>;
	query: string;
	close: () => void;
}

function PromptOptions({ box, query, close }: PromptOptionsProps): VNode {
	// A key opened the search: there is a keyboard, also where the list would spare the one of a phone.
	useLayoutEffect(() => box.current?.querySelector("input")?.focus({ preventScroll: true }), []);
	const matches = matchingPrompts(S.chatHistory, query);
	return (
		<div ref={box} className="prompt-search">
			<OptionList
				label={t("chat:a11y.promptSearchResults")}
				searchLabel={t("chat:a11y.promptSearch")}
				options={matches.map((prompt) => ({ value: prompt, label: promptLine(prompt, query) }))}
				onSearch={(next) => {
					promptQuery.value = next;
				}}
				status={matches.length === 0 ? t("chat:a11y.promptSearchEmpty") : undefined}
				onKeyDown={onListKey}
				onPick={(prompt) => {
					close();
					applyPrompt(prompt);
				}}
			/>
		</div>
	);
}

interface PromptSearchProps {
	/** The text of the composer, which gets the focus back. */
	field: HTMLTextAreaElement;
	/** The whole composer, which the list must not cover. */
	anchor: HTMLElement;
}

export function PromptSearch({ field, anchor }: PromptSearchProps): VNode | null {
	const box = useRef<HTMLDivElement>(null);
	const query = promptQuery.value;
	if (query === null) return null;
	const onClose = (): void => {
		// The composer itself cannot take the focus that the popover gives back.
		if (box.current?.contains(document.activeElement)) field.focus({ preventScroll: true });
		closePromptSearch();
	};
	return (
		<Popover anchor={anchor} label={t("chat:a11y.promptSearch")} matchWidth onClose={onClose}>
			{(close) => <PromptOptions box={box} query={query} close={close} />}
		</Popover>
	);
}
