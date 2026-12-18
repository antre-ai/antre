// The options of an OptionList: searching, grouping and moving between them.

import type { ComponentChildren, VNode } from "preact";
import type { IconName } from "./Icon";

export interface ComboboxOption<Value extends string = string> {
	value: Value;
	label: string;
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
}

/** Options that contain every word of `query` in one of their texts. */
export function matchOptions<Value extends string>(
	options: ReadonlyArray<ComboboxOption<Value>>,
	query: string,
): ComboboxOption<Value>[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return options.filter((option) => {
		const text = [option.label, option.value, option.description, option.meta, option.group].join(" ").toLowerCase();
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

/** The next enabled row from `from` in the direction of `step`, staying put at the ends. */
export function moveActive(options: ReadonlyArray<ComboboxOption>, from: number, step: number): number {
	for (let index = from + step; index >= 0 && index < options.length; index += step) {
		if (!options[index].disabled) return index;
	}
	return from;
}

/** A page up or down: the row `distance` away, else the enabled one nearest to it. */
export function movePage(options: ReadonlyArray<ComboboxOption>, from: number, distance: number): number {
	const target = Math.max(0, Math.min(from + distance, options.length - 1));
	if (!options[target]?.disabled) return target;
	const step = Math.sign(distance);
	const onward = moveActive(options, target, step);
	return onward === target ? moveActive(options, target, -step) : onward;
}

/** The first row that can be picked. */
export function firstEnabled(options: ReadonlyArray<ComboboxOption>): number {
	return Math.max(0, moveActive(options, -1, 1));
}
