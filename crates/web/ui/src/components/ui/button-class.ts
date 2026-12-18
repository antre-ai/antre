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
	/** Placement only (margins, flex, grid): never colours, sizes or type. */
	className?: string;
}

export function buttonClass({ variant = "neutral", size = "md", block, className }: ButtonStyle = {}): string {
	return classNames(
		"an-btn",
		variant !== "neutral" && `an-btn--${variant}`,
		size !== "md" && `an-btn--${size}`,
		block && "an-btn--block",
		className,
	);
}
