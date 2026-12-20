import type { ComponentChildren, Ref, VNode } from "preact";
import { t } from "../../i18n";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import type { RootProps } from "./root-props";

export interface CardProps extends RootProps<"section"> {
	icon?: IconName;
	title?: ComponentChildren;
	/** One line under the title. */
	meta?: ComponentChildren;
	/** Buttons or a switch at the end of the title line. */
	actions?: ComponentChildren;
	/** Buttons that end a form. The main one goes last. */
	footer?: ComponentChildren;
	/** A choice that the buttons of the footer depend on, on the line above them. */
	footerOptions?: ComponentChildren;
	/** `danger` is the zone of irreversible actions at the end of a page. */
	tone?: "default" | "danger";
	/** The one in use, or turned on, among several cards. */
	active?: boolean;
	/** Content goes edge to edge: a list, a table, a code block. */
	flush?: boolean;
	/**
	 * In a short box that scrolls, such as a request above the composer: its buttons stay in view, and a low screen
	 * takes its room from the spaces.
	 */
	docked?: boolean;
	/** Placement only. */
	className?: string;
	children?: ComponentChildren;
}

/** One subject with its settings or its details. Do not put a card in a card. */
export function Card({
	icon,
	title,
	meta,
	actions,
	footer,
	footerOptions,
	tone = "default",
	active,
	flush,
	docked,
	className,
	children,
	...rest
}: CardProps): VNode {
	return (
		<section
			{...rest}
			className={classNames(
				"an-card",
				tone === "danger" && "an-card--danger",
				docked && "an-card--docked",
				active && "is-active",
				className,
			)}
		>
			{title || actions ? (
				<div className="an-card__head">
					{icon ? <Icon name={icon} size="lg" /> : null}
					<div className="an-grow">
						{title ? <h3 className="an-h">{title}</h3> : null}
						{meta ? <div className="an-hint">{meta}</div> : null}
					</div>
					{actions ? <div className="an-actions">{actions}</div> : null}
				</div>
			) : null}
			{children ? <div className={flush ? "an-card__flush" : "an-card__body"}>{children}</div> : null}
			{footer || footerOptions ? (
				<div className="an-card__foot">
					{footerOptions ? <div className="an-card__options">{footerOptions}</div> : null}
					{footer}
				</div>
			) : null}
		</section>
	);
}

interface PageHeaderProps extends RootProps {
	title: ComponentChildren;
	subtitle?: ComponentChildren;
	actions?: ComponentChildren;
	/** Leaves a page opened from a list. */
	onBack?: () => void;
	className?: string;
}

/** Title of a page or of a settings section. */
export function PageHeader({ title, subtitle, actions, onBack, className, ...rest }: PageHeaderProps): VNode {
	return (
		<div {...rest} className={classNames("an-page-head", className)}>
			{onBack ? <IconButton icon="chevron-left" label={t("common:actions.back")} size="md" onClick={onBack} /> : null}
			<div className="an-grow">
				<h2 className="an-page-title">{title}</h2>
				{subtitle ? <p className="an-page-sub">{subtitle}</p> : null}
			</div>
			{actions ? <div className="an-actions">{actions}</div> : null}
		</div>
	);
}

interface ActionsProps extends Omit<RootProps, "align"> {
	align?: "start" | "end";
	/** To put the focus back on one of the buttons, or to find the row they belong to. */
	ref?: Ref<HTMLDivElement>;
	className?: string;
	children: ComponentChildren;
}

/** Buttons side by side; they wrap instead of overflowing. The main one goes last. */
export function Actions({ align = "start", className, children, ...rest }: ActionsProps): VNode {
	return (
		<div {...rest} className={classNames("an-actions", align === "end" && "an-actions--end", className)}>
			{children}
		</div>
	);
}
