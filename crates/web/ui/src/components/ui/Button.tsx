import type { AnchorHTMLAttributes, ComponentChildren, ComponentProps, VNode } from "preact";
import { t } from "../../i18n";
import { type BlockedProps, blockedAttributes } from "./blocked";
import { type ButtonSize, type ButtonStyle, buttonClass } from "./button-class";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Kbd";
import { plainText } from "./plain-text";
import { useRowName } from "./row-name";
import { Spinner } from "./Spinner";
import { cutTipAttributes, tipAttributes } from "./Tooltip";

interface ButtonContentProps {
	/** An icon of the set, or a drawn one such as a brand logo. */
	icon?: IconName | VNode;
	/** After the label: a chevron for a menu, an arrow for a link that leaves. */
	iconEnd?: IconName;
	/** Key hint, e.g. `Esc`. Hidden on touch. */
	shortcut?: string;
	children?: ComponentChildren;
}

function ButtonContent({
	icon,
	iconEnd,
	shortcut,
	children,
	busy,
	size,
}: ButtonContentProps & { busy?: boolean; size?: ButtonSize }): VNode {
	const iconSize = size === "sm" ? "sm" : "md";
	return (
		<>
			{busy ? <Spinner /> : typeof icon === "string" ? <Icon name={icon} size={iconSize} /> : icon}
			{plainText(children) === undefined ? children : <span className="an-btn__label">{children}</span>}
			{iconEnd ? <Icon name={iconEnd} size={iconSize} /> : null}
			{shortcut ? <Kbd>{shortcut}</Kbd> : null}
		</>
	);
}

export interface ButtonProps
	extends Omit<ComponentProps<"button">, "size" | "class" | "className" | "type" | "icon">,
		ButtonStyle,
		ButtonContentProps,
		BlockedProps {
	type?: "button" | "submit" | "reset";
	/** For a button that stays on. */
	pressed?: boolean;
	/** Tooltip that says more than the text. */
	title?: string;
}

export function Button({
	variant,
	size,
	block,
	className,
	type = "button",
	icon,
	iconEnd,
	shortcut,
	longLabel,
	busy,
	disabledReason,
	pressed,
	title,
	children,
	...rest
}: ButtonProps): VNode {
	const text = plainText(children);
	const tip = disabledReason ?? title;
	const name = useRowName(rest);
	return (
		<button
			aria-pressed={pressed}
			{...rest}
			{...name}
			{...(tip ? tipAttributes(tip, rest["aria-label"]?.toString() ?? text) : cutTipAttributes(text))}
			{...blockedAttributes({ busy, disabledReason })}
			type={type}
			className={buttonClass({ variant, size, block, longLabel, className })}
		>
			<ButtonContent icon={icon} iconEnd={iconEnd} shortcut={shortcut} busy={busy} size={size}>
				{children}
			</ButtonContent>
		</button>
	);
}

/** `Omit` flattens the union that ties `role` to `href`; every link here has an `href`. */
export type LinkAttributes = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

export interface ButtonLinkProps
	extends Omit<ComponentProps<"a">, "size" | "class" | "className" | "href" | "icon">,
		ButtonStyle,
		ButtonContentProps {
	href: string;
	/** Opens in a new tab, without access to this page, and shows the arrow that says so. */
	external?: boolean;
	/** Tooltip that says more than the text. */
	title?: string;
}

/** What every link to another tab has. */
export function newTabAttributes() {
	return {
		target: "_blank",
		rel: "noopener noreferrer",
		"aria-description": t("common:labels.newTab"),
	} as const;
}

/** A link that looks like a button: it goes somewhere, a `Button` does something. */
export function ButtonLink({
	variant,
	size,
	block,
	className,
	longLabel,
	icon,
	external,
	iconEnd = external ? "external" : undefined,
	shortcut,
	title,
	children,
	...rest
}: ButtonLinkProps): VNode {
	const text = plainText(children);
	const name = useRowName(rest);
	return (
		<a
			{...(title ? tipAttributes(title, text) : cutTipAttributes(text))}
			{...(external && newTabAttributes())}
			{...(rest as LinkAttributes)}
			{...name}
			className={buttonClass({ variant, size, block, longLabel, className })}
		>
			<ButtonContent icon={icon} iconEnd={iconEnd} shortcut={shortcut} size={size}>
				{children}
			</ButtonContent>
		</a>
	);
}
