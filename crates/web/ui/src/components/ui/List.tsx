import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";

interface ListProps {
	/** Names the list for screen readers when no heading does. */
	label?: string;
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
	/** Buttons of size `sm`, or a switch, at the end of the row. */
	actions?: ComponentChildren;
	/** Makes the whole row act; `actions` stay separate targets. */
	onSelect?: () => void;
	/** For a row whose `onSelect` shows or hides its `children`. */
	expanded?: boolean;
	href?: string;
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
	actions,
	onSelect,
	expanded,
	href,
	selected,
	disabled,
	children,
	className,
	...rest
}: ListRowProps): VNode {
	let heading: ComponentChildren = title;
	if (href && !disabled) {
		heading = (
			<a href={href} className="an-item__hit" aria-current={selected ? "true" : undefined}>
				{title}
			</a>
		);
	} else if (onSelect) {
		heading = (
			<button
				type="button"
				className="an-item__hit"
				disabled={disabled}
				aria-current={selected ? "true" : undefined}
				aria-expanded={expanded}
				onClick={onSelect}
			>
				{title}
			</button>
		);
	}
	return (
		<li {...rest} className={classNames("an-item", selected && "is-selected", disabled && "is-disabled", className)}>
			{typeof leading === "string" ? (
				<span className="an-avatar" aria-hidden="true">
					<Icon name={leading} />
				</span>
			) : (
				leading
			)}
			<div className="an-item__main">
				<div className="an-item__title">
					{heading}
					{badges}
				</div>
				{meta ? <div className="an-item__sub">{meta}</div> : null}
				{error ? <div className="an-item__sub is-error">{error}</div> : null}
			</div>
			{actions ? <div className="an-item__actions">{actions}</div> : null}
			{children ? <div className="an-item__body">{children}</div> : null}
		</li>
	);
}

/** One or two letters for a thing without a logo. */
export function Avatar({ children }: { children: ComponentChildren }): VNode {
	return (
		<span className="an-avatar" aria-hidden="true">
			{children}
		</span>
	);
}
