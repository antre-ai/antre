import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { t } from "../../i18n";
import { type BlockedProps, blockedAttributes } from "./blocked";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { PathText } from "./PathText";
import { plainText } from "./plain-text";
import { Spinner } from "./Spinner";
import { cutTipAttributes, tipAttributes } from "./Tooltip";

/**
 * `mono` for a file or a reference, `warn` for a mode that lowers a protection, `caution` for one that keeps
 * asking but works without a protection around it (on the host machine), `todo` for a choice still to make,
 * `plain` for a fact beside the controls of a toolbar.
 */
export type ChipLook = "default" | "mono" | "warn" | "caution" | "todo" | "plain";

interface ChipStyle {
	/** An icon of the set, or a drawn one such as a brand logo or a small `Avatar`. */
	icon?: IconName | VNode;
	look?: ChipLook;
	/** Tooltip that says more than the text. */
	title?: string;
	/** Placement only. */
	className?: string;
}

type Native<Tag extends "span" | "button"> = Omit<
	ComponentProps<Tag>,
	"class" | "className" | "size" | "icon" | "title"
>;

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
	/** A `Badge`, a `StatusDot` or an `Icon` after the text: never cut, and still there with `iconOnly`. */
	marks?: ComponentChildren;
}

function ChipIcon({ icon }: Pick<ChipStyle, "icon">): VNode | null {
	if (typeof icon === "string") return <Icon name={icon} size="sm" />;
	return icon ?? null;
}

const LOOK_CLASS = { mono: "file", warn: "mode", caution: "caution", todo: "todo", plain: "plain" };

function chipClass(look: ChipLook | undefined, className?: string): string {
	return classNames("an-chip", look && look !== "default" && `an-chip--${LOOK_CLASS[look]}`, className);
}

/** A small thing picked or attached: a file, a tag. */
export function Chip({ icon, look, title, onRemove, removeLabel, className, children, ...rest }: ChipProps): VNode {
	const remove = t("common:actions.remove");
	const isPath = look === "mono" && typeof children === "string" && /[\\/]/.test(children);
	const removeName = removeLabel ?? (typeof children === "string" ? `${remove} ${children}` : remove);
	const text = plainText(children);
	const tip = title ? tipAttributes(title, text) : isPath ? {} : cutTipAttributes(text);
	return (
		<span {...tip} {...rest} className={chipClass(look, className)}>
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
	marks,
	busy,
	disabledReason,
	title,
	className,
	children,
	...rest
}: ChipButtonProps): VNode {
	const text = plainText(children);
	const name = rest["aria-label"]?.toString() ?? label;
	const said = disabledReason ?? title ?? (iconOnly ? wholeName(name, text) : undefined);
	const tip = said ? tipAttributes(said, name ?? text) : cutTipAttributes(text);
	const shownLabel = <span className={iconOnly ? "sr-only" : "an-chip__label"}>{children}</span>;
	const shownMarks = marks ? <span className="an-chip__marks">{marks}</span> : null;
	return (
		<button
			aria-label={label}
			aria-pressed={pressed}
			aria-haspopup={popup}
			aria-expanded={popup ? !!expanded : undefined}
			{...rest}
			{...tip}
			{...blockedAttributes({ busy, disabledReason })}
			type="button"
			className={chipClass(
				look,
				classNames("an-chip--button", iconOnly && !marks && "an-chip--icon", pressed && "is-on", className),
			)}
		>
			{busy ? <Spinner /> : <ChipIcon icon={icon} />}
			{shownMarks && !iconOnly ? (
				<span className="an-chip__body">
					{shownLabel}
					{shownMarks}
				</span>
			) : (
				<>
					{shownLabel}
					{shownMarks}
				</>
			)}
			{popup && !iconOnly ? <Icon name="chevron-down" size="sm" /> : null}
		</button>
	);
}
