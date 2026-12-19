import type { VNode } from "preact";
import { type BrandName, brandNames } from "../../theme/icons";
import { classNames } from "./class-names";
import { Icon, type IconProps } from "./Icon";

export type { BrandName };

interface BrandIconProps extends Pick<IconProps, "size" | "className"> {
	/** The type of a channel: "telegram", "msteams"… A service without a logo gets the icon of a chat. */
	name: string;
}

/** The logo of a messaging service, in the colour of the text around it. Decorative, as an `Icon`. */
export function BrandIcon({ name, size = "md", className }: BrandIconProps): VNode {
	if (!(brandNames as readonly string[]).includes(name)) return <Icon name="chat" size={size} className={className} />;
	return (
		<span
			className={classNames("an-i", `an-brand-${name}`, size !== "md" && `an-i--${size}`, className)}
			aria-hidden="true"
		/>
	);
}
