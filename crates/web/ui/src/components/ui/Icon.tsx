import type { VNode } from "preact";
import type { IconName } from "../../theme/icons";
import { classNames } from "./class-names";

export type { IconName };

export interface IconProps {
	name: IconName;
	/** 14, 16 or 20 px; `xl`, 44 px, is for the mark of Antre. */
	size?: "sm" | "md" | "lg" | "xl";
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
