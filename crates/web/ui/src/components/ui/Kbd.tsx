import type { ComponentChildren, VNode } from "preact";

/** A key or a key combination. */
export function Kbd({ children }: { children: ComponentChildren }): VNode {
	return <kbd className="an-kbd">{children}</kbd>;
}
