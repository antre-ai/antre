import type { ComponentChildren, VNode } from "preact";
import { keyCombination } from "./keys";

type KbdProps =
	/** Keys pressed together, e.g. `["Mod", "Shift", "O"]`: written as on the user's system. */
	{ keys: readonly string[]; children?: undefined } | { keys?: undefined; children: ComponentChildren };

/** A key or a key combination. Hidden on touch screens, except as a value in a list of shortcuts. */
export function Kbd({ keys, children }: KbdProps): VNode {
	return <kbd className="an-kbd">{keys ? keyCombination(keys) : children}</kbd>;
}
