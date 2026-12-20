import type { ComponentChildren, ComponentProps, Ref, VNode } from "preact";
import { newTabAttributes } from "./Button";
import { classNames } from "./class-names";
import { useUniqueId } from "./hooks";
import { Icon, type IconName } from "./Icon";
import { RowContext, titleText } from "./row-name";

interface ListProps {
	/** Names the list for screen readers when no heading does. */
	label?: string;
	/** To put the focus on a row when another one goes. */
	ref?: Ref<HTMLUListElement>;
	className?: string;
	"data-testid"?: string;
	children: ComponentChildren;
}

/** Rows that share one frame: providers, channels, keys. */
export function List({ label, className, children, ...rest }: ListProps): VNode {
	return (
		<ul {...rest} aria-label={label} className={classNames("an-list", className)}>
			{children}
		</ul>
	);
}

export interface ListRowProps
	extends Omit<ComponentProps<"li">, "title" | "class" | "className" | "onSelect" | "icon" | "label"> {
	title: ComponentChildren;
	/** Detail under the title: a line, or several blocks. */
	meta?: ComponentChildren;
	/** What is wrong with it, under the detail. */
	error?: ComponentChildren;
	/** An icon, or an avatar of one or two letters. */
	leading?: IconName | VNode;
	/** State, after the title. */
	badges?: ComponentChildren;
	/** Text at the end of the row: a date, a size, what the row does ("Open in the pane"). */
	trailing?: string;
	/** `accent` when `trailing` says what a click on the row does; muted otherwise. */
	trailingTone?: "muted" | "accent";
	/** Buttons of size `sm`, or a switch, at the end of the row. */
	actions?: ComponentChildren;
	/**
	 * For rows with the same buttons: for a screen reader, each one is named after its row too, "Edit Writer".
	 * A short text takes the place of a title that may be long.
	 */
	nameActions?: boolean | string;
	/** Makes the whole row act; `actions` stay separate targets. */
	onSelect?: () => void;
	/** Opens this address in a new tab, in place of `onSelect`. */
	href?: string;
	/** For a row whose `onSelect` shows or hides its `children`: adds a chevron. */
	expanded?: boolean;
	/** For a row whose `onSelect` turns something on or off, such as what a pane shows. */
	pressed?: boolean;
	/** The current one among the rows. */
	selected?: boolean;
	disabled?: boolean;
	/** Under the row, inside its frame: the opened detail. */
	children?: ComponentChildren;
	/** Placement only. */
	className?: string;
}

/** Extra attributes go to the `<li>`: a context menu, a test id, a drag handler. */
export function ListRow({
	title,
	meta,
	error,
	leading,
	badges,
	trailing,
	trailingTone = "muted",
	actions,
	nameActions,
	onSelect,
	href,
	expanded,
	pressed,
	selected,
	disabled,
	children,
	className,
	...rest
}: ListRowProps): VNode {
	const titleId = useUniqueId();
	// An element of its own even without an action: the badges after it are not part of it.
	let heading: ComponentChildren = typeof title === "string" ? <span>{title}</span> : title;
	if (onSelect) {
		heading = (
			<button
				type="button"
				className="an-item__hit"
				disabled={disabled}
				aria-current={selected ? "true" : undefined}
				aria-expanded={expanded}
				aria-pressed={pressed}
				onClick={onSelect}
			>
				{title}
			</button>
		);
	}
	if (href) {
		heading = (
			<a className="an-item__hit" href={href} {...newTabAttributes()}>
				{title}
			</a>
		);
	}
	const text = trailing ? (
		<span className={classNames("an-item__trailing", trailingTone === "accent" && "is-accent")}>{trailing}</span>
	) : null;
	const fullName = nameActions ? titleText(title) : "";
	const shortName = typeof nameActions === "string" && nameActions !== fullName ? nameActions : undefined;
	const row = nameActions ? { titleId, title: shortName ?? fullName } : null;
	const controls = actions ? (
		<div className="an-item__actions">
			<RowContext.Provider value={row}>{actions}</RowContext.Provider>
		</div>
	) : null;
	return (
		<li
			{...rest}
			className={classNames("an-item", (selected || pressed) && "is-selected", disabled && "is-disabled", className)}
		>
			{typeof leading === "string" ? (
				<span className="an-avatar" aria-hidden="true">
					<Icon name={leading} />
				</span>
			) : (
				leading
			)}
			<div className="an-item__main">
				<div className="an-item__title">
					{nameActions && !shortName ? (
						<span id={titleId} className="an-host">
							{heading}
						</span>
					) : (
						heading
					)}
					{shortName ? (
						<span id={titleId} hidden>
							{shortName}
						</span>
					) : null}
					{badges}
				</div>
				{meta ? <div className="an-item__sub">{meta}</div> : null}
				{error ? <div className="an-item__sub is-error">{error}</div> : null}
			</div>
			{expanded === undefined ? (
				<>
					{text}
					{controls}
					{href ? <Icon name="external" size="sm" className="an-item__chevron" /> : null}
				</>
			) : (
				<>
					{controls ? text : null}
					{/* With what it follows, so that it never goes alone on a line. */}
					<div className="an-item__end">
						{controls ?? text}
						<Icon name="chevron-down" size="sm" className={classNames("an-item__chevron", expanded && "is-flipped")} />
					</div>
				</>
			)}
			{children ? <div className="an-item__body">{children}</div> : null}
		</li>
	);
}

interface AvatarProps {
	/** `sm` on a line of text, such as the icon of a chip. */
	size?: "sm" | "md";
	/** A person: round, in the accent colour. */
	person?: boolean;
	children: ComponentChildren;
}

/** One or two letters, or an emoji, for a thing without a logo. */
export function Avatar({ size, person, children }: AvatarProps): VNode {
	return (
		<span
			className={classNames("an-avatar", size === "sm" && "an-avatar--sm", person && "an-avatar--person")}
			aria-hidden="true"
		>
			{children}
		</span>
	);
}
