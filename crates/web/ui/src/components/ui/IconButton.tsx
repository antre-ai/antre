import type { ComponentProps, VNode } from "preact";
import type { LinkAttributes } from "./Button";
import { type BlockedProps, blockedAttributes } from "./blocked";
import type { ButtonSize } from "./button-class";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { useRowName } from "./row-name";
import { Spinner } from "./Spinner";
import { tipAttributes } from "./Tooltip";

interface IconButtonLook {
	icon: IconName;
	/** Read by screen readers and shown as the tooltip. */
	label: string;
	/** Tooltip when it should say more than `label`. */
	title?: string;
	/** `danger` turns red on hover; `active` marks an option that is on. */
	tone?: "default" | "danger" | "active";
	/** Use the size of the buttons beside it; `sm` in rows and toolbars. */
	size?: ButtonSize;
	/** Placement only. */
	className?: string;
}

export interface IconButtonProps
	extends Omit<ComponentProps<"button">, "size" | "class" | "className" | "type" | "icon" | "label" | "title">,
		IconButtonLook,
		BlockedProps {
	/** For a button that stays on. */
	pressed?: boolean;
	/** For a button that opens something. */
	expanded?: boolean;
	testId?: string;
}

function iconButtonClass(size: ButtonSize, tone: IconButtonLook["tone"], className?: string): string {
	return classNames(
		"an-btn",
		"an-btn--ghost",
		"an-btn--icon",
		size !== "md" && `an-btn--${size}`,
		tone && tone !== "default" && `an-icon-btn--${tone}`,
		className,
	);
}

/** An action whose icon everyone knows, where a text button would not fit. */
export function IconButton({
	icon,
	label,
	title,
	tone,
	size = "sm",
	className,
	pressed,
	expanded,
	busy,
	disabledReason,
	testId,
	...rest
}: IconButtonProps): VNode {
	const name = useRowName({ ...rest, "aria-label": label });
	return (
		<button
			aria-label={label}
			aria-pressed={pressed}
			aria-expanded={expanded}
			data-testid={testId}
			{...tipAttributes(disabledReason ?? title ?? label, label)}
			{...rest}
			{...name}
			{...blockedAttributes({ busy, disabledReason })}
			type="button"
			className={iconButtonClass(size, tone, className)}
		>
			{busy ? <Spinner /> : <Icon name={icon} size={size} />}
		</button>
	);
}

export interface IconLinkProps
	extends Omit<ComponentProps<"a">, "size" | "class" | "className" | "icon" | "label" | "title" | "href">,
		IconButtonLook {
	href: string;
}

/** An icon button that goes somewhere or downloads a file. */
export function IconLink({ icon, label, title, tone, size = "sm", className, href, ...rest }: IconLinkProps): VNode {
	const name = useRowName({ ...rest, "aria-label": label });
	return (
		<a
			href={href}
			aria-label={label}
			{...tipAttributes(title ?? label, label)}
			{...(rest as Omit<LinkAttributes, "href">)}
			{...name}
			className={iconButtonClass(size, tone, className)}
		>
			<Icon name={icon} size={size} />
		</a>
	);
}
