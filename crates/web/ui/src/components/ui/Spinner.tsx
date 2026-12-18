import type { VNode } from "preact";
import { classNames } from "./class-names";

interface SpinnerProps {
	/** `agent` is the lantern gold kept for a working agent; anything else takes the text colour. */
	tone?: "current" | "agent";
	className?: string;
}

/** Decorative: give the waiting state in words too (`Loading`, `aria-busy`). */
export function Spinner({ tone = "current", className }: SpinnerProps): VNode {
	return (
		<span className={classNames("an-spin", tone === "current" && "an-spin--current", className)} aria-hidden="true" />
	);
}
