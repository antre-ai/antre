// ── Ctrl+R: search the prompts sent before ──────────────────
//
// Opens a search box over the composer. Typing filters the prompt history
// (newest first); Enter or a click puts the prompt in the composer, Ctrl+R
// again moves to the next older match, Escape closes.

import { signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { t } from "../../i18n";
import * as S from "../../state";
import { targetValue } from "../../typed-events";
import { useActiveOptionInView } from "./use-active-option";

const MAX_MATCHES = 20;

interface SearchState {
	query: string;
	active: number;
}

export const promptSearchState = signal<SearchState | null>(null);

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
	if (!promptSearchState.value) return;
	promptSearchState.value = null;
	composer()?.focus();
}

function applyPrompt(prompt: string): void {
	const input = composer();
	promptSearchState.value = null;
	if (!input) return;
	input.value = prompt;
	input.focus();
	input.setSelectionRange(prompt.length, prompt.length);
	input.dispatchEvent(new Event("input"));
}

/** Call in the composer keydown handler; returns true when it opened the search. */
export function promptSearchHandleKeydown(e: KeyboardEvent): boolean {
	if (!(e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "r")) return false;
	e.preventDefault();
	promptSearchState.value = { query: "", active: 0 };
	return true;
}

function onSearchKeydown(e: KeyboardEvent, matches: string[]): void {
	const state = promptSearchState.value;
	if (!state) return;
	const step = (delta: number): void => {
		if (matches.length === 0) return;
		promptSearchState.value = { ...state, active: (state.active + delta + matches.length) % matches.length };
	};
	if (e.key === "Escape") {
		e.preventDefault();
		// Esc also stops a running reply: here it only closes the search.
		e.stopPropagation();
		closePromptSearch();
	} else if (e.key === "Enter") {
		e.preventDefault();
		e.stopPropagation();
		const prompt = matches[state.active];
		if (prompt === undefined) closePromptSearch();
		else applyPrompt(prompt);
	} else if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "r")) {
		e.preventDefault();
		step(1);
	} else if (e.key === "ArrowUp") {
		e.preventDefault();
		step(-1);
	}
}

export function PromptSearch() {
	const state = promptSearchState.value;
	const inputRef = useRef<HTMLInputElement>(null);
	// Layout effect: a passive one can run frames later, after Esc already
	// closed the search, and would focus the removed input.
	useLayoutEffect(() => {
		if (promptSearchState.value) inputRef.current?.focus();
	}, [state !== null]);
	const activeRef = useActiveOptionInView(state?.active);
	if (!state) return null;
	const matches = matchingPrompts(S.chatHistory, state.query);
	return (
		<div className="slash-menu prompt-search">
			<input
				ref={inputRef}
				type="search"
				className="an-input h-8 w-full shrink-0 text-sm"
				aria-label={t("chat:a11y.promptSearch")}
				placeholder={t("chat:a11y.promptSearch")}
				value={state.query}
				onInput={(e) => {
					promptSearchState.value = { query: targetValue(e), active: 0 };
				}}
				onKeyDown={(e) => onSearchKeydown(e, matches)}
				onBlur={() => {
					promptSearchState.value = null;
				}}
			/>
			{matches.length === 0 ? (
				<div className="slash-menu-item">
					<span className="slash-desc">{t("chat:a11y.promptSearchEmpty")}</span>
				</div>
			) : (
				<div role="listbox" className="prompt-search-results" aria-label={t("chat:a11y.promptSearchResults")}>
					{matches.map((prompt, index) => (
						<div
							key={prompt}
							ref={index === state.active ? activeRef : undefined}
							role="option"
							aria-selected={index === state.active}
							tabIndex={-1}
							className={`slash-menu-item${index === state.active ? " active" : ""}`}
							onMouseDown={(e) => {
								e.preventDefault();
								applyPrompt(prompt);
							}}
						>
							<span className="prompt-search-text">{prompt}</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
