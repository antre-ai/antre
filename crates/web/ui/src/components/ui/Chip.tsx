import type { ComponentProps, VNode } from "preact";
import { t } from "../../i18n";
import { type BlockedProps, blockedAttributes } from "./blocked";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { PathText } from "./PathText";
import { plainText } from "./plain-text";
import { Spinner } from "./Spinner";
import { cutTipAttributes, tipAttributes } from "./Tooltip";

/** `mono` for a file or a reference, `warn` for a mode that lowers a protection. */
export type ChipLook = "default" | "mono" | "warn";

interface ChipStyle {
	/** An icon of the set, or a drawn one such as a brand logo or a small `Avatar`. */
	icon?: IconName | VNode;
	look?: ChipLook;
	/** Placement only. */
	className?: string;
}

type Native<Tag extends "span" | "button"> = Omit<ComponentProps<Tag>, "class" | "className" | "size" | "icon">;

export interface ChipProps extends Native<"span">, ChipStyle {
	/** Shows a cross that takes the chip away. */
	onRemove?: (event: MouseEvent) => void;
	/** Says what the cross removes; built from the text of the chip when it is plain text. */
	removeLabel?: string;
}

export interface ChipButtonProps extends Omit<Native<"button">, "type" | "label">, ChipStyle, BlockedProps {
	/** For a filter or an option that stays on. */
	pressed?: boolean;
	/** What it opens; adds the chevron. */
	popup?: "menu" | "listbox" | "dialog";
	/** Whether that is open. */
	expanded?: boolean;
	/** Accessible name when the text alone is not enough. */
	label?: string;
	/** Where there is no room for the text: it stays in the name of the chip and in its tooltip. Needs an `icon`. */
	iconOnly?: boolean;
}

function ChipIcon({ icon }: Pick<ChipStyle, "icon">): VNode | null {
	if (typeof icon === "string") return <Icon name={icon} size="sm" />;
	return icon ?? null;
}

function chipClass(look: ChipLook | undefined, className?: string): string {
	return classNames("an-chip", look === "mono" && "an-chip--file", look === "warn" && "an-chip--mode", className);
}

/** A small thing picked or attached: a file, a tag. */
export function Chip({ icon, look, onRemove, removeLabel, className, children, ...rest }: ChipProps): VNode {
	const remove = t("common:actions.remove");
	const isPath = look === "mono" && typeof children === "string" && /[\\/]/.test(children);
	const removeName = removeLabel ?? (typeof children === "string" ? `${remove} ${children}` : remove);
	return (
		<span {...(isPath ? {} : cutTipAttributes(plainText(children)))} {...rest} className={chipClass(look, className)}>
			<ChipIcon icon={icon} />
			<span className="an-chip__label">{isPath ? <PathText path={children} /> : children}</span>
			{onRemove ? (
				<button type="button" className="an-chip__remove" aria-label={removeName} onClick={onRemove}>
					<Icon name="x" size="sm" />
				</button>
			) : null}
		</span>
	);
}

/** "Branch: main", from the name of a chip and the text it has no room for. */
function wholeName(name: string | undefined, text: string | undefined): string | undefined {
	if (!(name && text)) return name ?? text;
	if (name.toLowerCase().includes(text.toLowerCase())) return name;
	return t("common:labels.nameAndValue", { name, value: text });
}

/** A compact control of a toolbar: a filter, the model, the effort. */
export function ChipButton({
	icon,
	look,
	pressed,
	popup,
	expanded,
	label,
	iconOnly,
	busy,
	disabledReason,
	className,
	children,
	...rest
}: ChipButtonProps): VNode {
	const text = plainText(children);
	const name = rest["aria-label"]?.toString() ?? label;
	const tip = iconOnly ? tipAttributes(wholeName(name, text), name ?? text) : cutTipAttributes(text);
	return (
		<button
			aria-label={label}
			aria-pressed={pressed}
			aria-haspopup={popup}
			aria-expanded={popup ? !!expanded : undefined}
			{...rest}
			{...(disabledReason ? tipAttributes(disabledReason) : tip)}
			{...blockedAttributes({ busy, disabledReason })}
			type="button"
			className={chipClass(
				look,
				classNames("an-chip--button", iconOnly && "an-chip--icon", pressed && "is-on", className),
			)}
		>
			{busy ? <Spinner /> : <ChipIcon icon={icon} />}
			<span className={iconOnly ? "sr-only" : "an-chip__label"}>{children}</span>
			{popup && !iconOnly ? <Icon name="chevron-down" size="sm" /> : null}
		</button>
	);
}
