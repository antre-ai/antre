// The options of an OptionList: searching, grouping and moving between them.

import type { ComponentChildren, VNode } from "preact";
import type { IconName } from "./Icon";

export interface ComboboxOption<Value extends string = string> {
	value: Value;
	label: string;
	/** Muted text right after the label: the arguments of a command. Searched too. */
	suffix?: string;
	/** A second, smaller line under the label. Searched too. */
	description?: string;
	/** Muted text at the end of the row, such as the provider of a model. Searched too. */
	meta?: string;
	/** An icon of the set, or a drawn one such as a brand logo. */
	icon?: IconName | VNode;
	badges?: ComponentChildren;
	/** Title above the first option of each group. Options of a group follow each other. */
	group?: string;
	disabled?: boolean;
	/** Why it cannot be picked: disables it, and stays readable under the label. The arrows stop on it, to read it. */
	disabledReason?: string;
}

/** What a group shows besides its title. */
export interface OptionGroup {
	/** The `group` of its options. */
	name: string;
	/** Muted text after the title: how many there are, what is wrong with them. */
	status?: string;
	/**
	 * Lets the title fold its options. `true` and `false` are how the list opens: what the user chose, kept from
	 * `onFold`. `"auto"`, until there is a choice, folds the group unless it holds the option in use. A search shows
	 * them all.
	 */
	folded?: boolean | "auto";
}

/** Options that contain every word of `query` in one of their texts. */
export function matchOptions<Value extends string>(
	options: ReadonlyArray<ComboboxOption<Value>>,
	query: string,
): ComboboxOption<Value>[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return options.filter((option) => {
		const { label, value, suffix, description, meta, group } = option;
		const text = [label, value, suffix, description, meta, group].join(" ").toLowerCase();
		return words.every((word) => text.includes(word));
	});
}

interface Group<Value extends string> {
	name: string | undefined;
	options: ComboboxOption<Value>[];
}

export function groupOptions<Value extends string>(all: ReadonlyArray<ComboboxOption<Value>>): Group<Value>[] {
	const groups: Group<Value>[] = [];
	for (const option of all) {
		const last = groups[groups.length - 1];
		if (last && last.name === option.group) last.options.push(option);
		else groups.push({ name: option.group, options: [option] });
	}
	return groups;
}

interface Stop {
	/** The arrows pass over it. */
	disabled?: boolean;
}

/** Something the arrows stop on: an option in sight, or a title that folds. */
export interface Row<Value extends string = string> {
	key: string;
	disabled: boolean;
	/** Cannot be picked, but says why: the arrows stop on it. */
	blocked: boolean;
	option?: ComboboxOption<Value>;
}

/** A group as it is drawn: its title is a row only when it folds. */
interface ShownGroup<Value extends string = string> {
	key: string;
	name: string | undefined;
	status?: string;
	folded?: boolean;
	title?: Row<Value>;
	rows: Row<Value>[];
}

export const optionKey = (value: string): string => `option:${value}`;
export const titleKey = (name: string): string => `group:${name}`;

/** `foldedOf` answers `undefined` for a group that does not fold. */
export function showGroups<Value extends string>(
	options: ReadonlyArray<ComboboxOption<Value>>,
	details: ReadonlyArray<OptionGroup> | undefined,
	foldedOf: (group: OptionGroup, options: ReadonlyArray<ComboboxOption<Value>>) => boolean | undefined,
): ShownGroup<Value>[] {
	return groupOptions(options).map((group) => {
		const detail = details?.find((each) => each.name === group.name);
		const folded = detail && foldedOf(detail, group.options);
		return {
			key: optionKey(group.options[0].value),
			name: group.name,
			status: detail?.status,
			folded,
			title:
				detail && folded !== undefined ? { key: titleKey(detail.name), disabled: false, blocked: false } : undefined,
			rows: folded
				? []
				: group.options.map((option) => ({
						key: optionKey(option.value),
						disabled: !!option.disabled && !option.disabledReason,
						blocked: !!option.disabledReason,
						option,
					})),
		};
	});
}

/** The next enabled row from `from` in the direction of `step`, staying put at the ends. */
export function moveActive(rows: ReadonlyArray<Stop>, from: number, step: number): number {
	for (let index = from + step; index >= 0 && index < rows.length; index += step) {
		if (!rows[index].disabled) return index;
	}
	return from;
}

/** The same, going from one end to the other. */
export function cycleActive(rows: ReadonlyArray<Stop>, from: number, step: number): number {
	const next = moveActive(rows, from, step);
	return next === from ? moveActive(rows, step > 0 ? -1 : rows.length, step) : next;
}

/** A page up or down: the row `distance` away, else the enabled one nearest to it. */
export function movePage(rows: ReadonlyArray<Stop>, from: number, distance: number): number {
	const target = Math.max(0, Math.min(from + distance, rows.length - 1));
	if (!rows[target]?.disabled) return target;
	const step = Math.sign(distance);
	const onward = moveActive(rows, target, step);
	return onward === target ? moveActive(rows, target, -step) : onward;
}

/** The first row that the arrows reach. */
export function firstEnabled(rows: ReadonlyArray<Stop>): number {
	return Math.max(0, moveActive(rows, -1, 1));
}

/** The first of the rows asked for, else the first option that can be picked, else the first title; -1 when there is none. */
export function rowOf(rows: ReadonlyArray<Row>, ...wanted: ReadonlyArray<string | null | undefined>): number {
	for (const key of wanted) {
		const index = rows.findIndex((row) => row.key === key && !row.disabled);
		if (index >= 0) return index;
	}
	const canPick = (row: Row): boolean => !(row.disabled || row.blocked);
	const option = rows.findIndex((row) => row.option && canPick(row));
	return option >= 0 ? option : rows.findIndex(canPick);
}
