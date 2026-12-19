// ── Commands proposed while one is typed in the composer ─────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import type { ComboboxOption } from "../../components/ui/Combobox";
import { FieldOptions } from "../../components/ui/FieldOptions";
import type { PickedBy } from "../../components/ui/OptionList";
import { t } from "../../i18n";
import * as S from "../../state";
import { customCommands, refreshCustomCommands } from "./custom-commands";
import { type ModelCompletion, modelCompletions } from "./model-completion";
import { isBuiltinSlashCommand, slashCommands } from "./slash-commands";

interface SlashCommandEntry {
	name: string;
	description: string;
	args?: string;
}

interface SlashMenuState {
	commands?: SlashCommandEntry[];
	/** What can follow `/model `. */
	completions?: ModelCompletion[];
}

const slashMenu = signal<SlashMenuState | null>(null);
/** The reader closed the menu: a list of commands that arrives late must not open it again. */
let closed = false;

function composer(): HTMLTextAreaElement | null {
	return S.chatInput as HTMLTextAreaElement | null;
}

/** Built-in commands, then custom ones whose name no built-in takes. */
function allCommands(): SlashCommandEntry[] {
	const custom = customCommands()
		.filter((command) => !isBuiltinSlashCommand(command.name))
		.map((command) => ({
			name: command.name,
			description: command.description ? `${command.description} (${command.source})` : `(${command.source})`,
			args: command.argumentHint,
		}));
	return [...slashCommands, ...custom];
}

function showCommands(typed: string): void {
	const commands = allCommands().filter((command) => `/${command.name}`.startsWith(typed));
	slashMenu.value = commands.length > 0 ? { commands } : null;
}

export function slashHideMenu(): void {
	slashMenu.value = null;
}

function closeMenu(): void {
	closed = true;
	slashHideMenu();
}

/** Call on every input of the composer. */
export function slashHandleInput(): void {
	closed = false;
	const text = composer()?.value ?? "";
	if (text.startsWith("/model ") && !text.includes("\n")) {
		const completions = modelCompletions(text.slice("/model ".length));
		slashMenu.value = completions.length > 0 ? { completions } : null;
		return;
	}
	if (!text.startsWith("/") || text.includes(" ")) {
		slashHideMenu();
		return;
	}
	showCommands(text);
	// Command files change on disk: list them again when a command starts.
	if (text !== "/") return;
	void refreshCustomCommands(S.activeSessionKey).then(() => {
		const now = composer()?.value ?? "";
		if (!closed && now.startsWith("/") && !now.includes(" ")) showCommands(now);
	});
}

/** Writes `text` in the composer, and waits there for what follows it. */
function writeCommand(text: string): void {
	const input = composer();
	if (!input) return;
	input.value = `${text} `;
	input.focus();
	input.setSelectionRange(input.value.length, input.value.length);
}

function sendCommand(text: string, onSend: () => void): void {
	const input = composer();
	if (!input) return;
	input.value = text;
	onSend();
}

/**
 * Enter runs a command that takes no arguments, or that was typed in full. A
 * click and Tab only write it.
 */
function pickCommand(command: SlashCommandEntry, by: PickedBy, onSend: () => void): void {
	const text = `/${command.name}`;
	const typedInFull = composer()?.value.trim() === text;
	slashHideMenu();
	if (by === "Enter" && (!command.args || typedInFull)) sendCommand(text, onSend);
	else writeCommand(text);
}

function pickCompletion({ insert, more }: ModelCompletion, by: PickedBy, onSend: () => void): void {
	slashHideMenu();
	if (more) {
		writeCommand(insert);
		slashHandleInput();
	} else if (by === "Enter") {
		sendCommand(insert, onSend);
	} else {
		const input = composer();
		if (!input) return;
		input.value = insert;
		input.focus();
		input.setSelectionRange(insert.length, insert.length);
	}
}

interface SlashMenuProps {
	field: HTMLElement;
	/** The whole composer. */
	anchor: HTMLElement;
	/** Sends what is in the composer. */
	onSend: () => void;
}

export function SlashMenu({ field, anchor, onSend }: SlashMenuProps): VNode | null {
	const { commands, completions } = slashMenu.value ?? {};
	if (!(commands || completions)) return null;
	const options: ComboboxOption[] = completions
		? completions.map(({ insert, name, description }) => ({ value: insert, label: name, description }))
		: (commands ?? []).map(({ name, args, description }) => ({
				value: `/${name}`,
				label: `/${name}`,
				suffix: args,
				description,
			}));
	return (
		<FieldOptions
			data-testid="slash-menu"
			field={field}
			anchor={anchor}
			label={t("chat:a11y.commands")}
			options={options}
			// Enter then sends the model that was typed, until an arrow has chosen another.
			preselect={!completions}
			onClose={closeMenu}
			onPick={(value, by) => {
				const completion = completions?.find((each) => each.insert === value);
				if (completion) pickCompletion(completion, by, onSend);
				const command = commands?.find((each) => `/${each.name}` === value);
				if (command) pickCommand(command, by, onSend);
			}}
		/>
	);
}
