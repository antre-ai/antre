// Classes of the shared button. `Button` and `ButtonLink` build on it; only
// elements that cannot be components (a `<summary>`, a `<label>` around a file
// input) should call it directly.

import { classNames } from "./class-names";

export type ButtonVariant = "neutral" | "primary" | "ghost" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonStyle {
	/** One `primary` per group of actions. `danger` is for what cannot be undone. */
	variant?: ButtonVariant;
	size?: ButtonSize;
	/** Take the full width of the container. */
	block?: boolean;
	/**
	 * For a label that an agent, a server or the user wrote: `cut` keeps it on one line, with the whole text in the
	 * tooltip; `wrap` gives it the lines it needs. By itself a label is cut where its container ends, and wraps in
	 * `Actions` and in the foot of a dialog.
	 */
	longLabel?: "cut" | "wrap";
	/** Placement only (margins, flex, grid): never colours, sizes or type. */
	className?: string;
}

export function buttonClass({
	variant = "neutral",
	size = "md",
	block,
	longLabel,
	className,
}: ButtonStyle = {}): string {
	return classNames(
		"an-btn",
		variant !== "neutral" && `an-btn--${variant}`,
		size !== "md" && `an-btn--${size}`,
		block && "an-btn--block",
		longLabel && `an-btn--${longLabel}`,
		className,
	);
}
