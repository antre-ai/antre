// Keyboard of a group where one item is in the tab order and the arrows move
// between the others (tabs, segmented controls, choice cards): the WAI-ARIA
// roving tabindex. Items carry their value in `data-value`.

import type { ComponentChildren } from "preact";

/** `auto`: reaching an item picks it. `manual`: the arrows only move, Enter or Space picks. */
export type Activation = "auto" | "manual";

type Axis = "horizontal" | "both";

const STEPS: Record<Axis, Record<string, number>> = {
	horizontal: { ArrowRight: 1, ArrowLeft: -1 },
	both: { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 },
};

/** Index reached from `current` by an arrow, Home or End key, or -1 when the key does not move. */
export function nextIndex(key: string, current: number, count: number, axis: Axis = "horizontal"): number {
	if (count === 0) return -1;
	const step = STEPS[axis][key];
	if (step !== undefined) return (current + step + count) % count;
	if (key === "Home") return 0;
	if (key === "End") return count - 1;
	return -1;
}

interface RovingOptions<Value extends string> {
	/** The arrows stop on an item with a reason, to let it be read, but never pick it. */
	items: ReadonlyArray<{ value: Value; disabled?: boolean; disabledReason?: ComponentChildren }>;
	current: Value | null;
	onReach: (value: Value) => void;
	activation?: Activation;
	axis?: Axis;
}

interface RovingGroup<Value extends string> {
	onKeyDown: (event: KeyboardEvent) => void;
	tabIndex: (value: Value) => 0 | -1;
}

export function rovingGroup<Value extends string>({
	items,
	current,
	onReach,
	activation = "auto",
	axis,
}: RovingOptions<Value>): RovingGroup<Value> {
	const reachable = items.filter((item) => !item.disabled);
	const enabled = reachable.filter((item) => !item.disabledReason);
	// Nothing picked yet, or a value that is gone: the group must still be reachable.
	const tabStop = reachable.some((item) => item.value === current) ? current : (enabled[0] ?? reachable[0])?.value;
	return {
		tabIndex: (value) => (value === tabStop ? 0 : -1),
		onKeyDown: (event) => {
			// Alt or Cmd with an arrow goes back in the browser's history.
			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
			const group = event.currentTarget as HTMLElement;
			const elements = [...group.querySelectorAll<HTMLElement>("[data-value]")].filter(
				(element) => !element.matches(":disabled"),
			);
			const index = nextIndex(
				event.key,
				elements.indexOf(document.activeElement as HTMLElement),
				elements.length,
				axis,
			);
			if (index < 0) return;
			event.preventDefault();
			elements[index].focus();
			const reached = enabled.find((item) => item.value === elements[index].dataset.value);
			if (reached && activation === "auto") onReach(reached.value);
		},
	};
}
