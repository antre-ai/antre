import type { VNode } from "preact";
import type { IconName } from "../../theme/icons";
import { classNames } from "./class-names";

export type { IconName };

export interface IconProps {
	name: IconName;
	/** 14, 16 or 20 px. */
	size?: "sm" | "md" | "lg";
	className?: string;
}

/** Always decorative: the control or the text beside it carries the meaning. */
export function Icon({ name, size = "md", className }: IconProps): VNode {
	return (
		<span
			className={classNames("an-i", `an-i-${name}`, size !== "md" && `an-i--${size}`, className)}
			aria-hidden="true"
		/>
	);
}
