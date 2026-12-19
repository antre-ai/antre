// What a view shows when it has nothing to show yet, or nothing at all.

import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import type { RootProps } from "./root-props";
import { Spinner } from "./Spinner";

interface EmptyStateProps extends RootProps {
	icon?: IconName;
	/** What is missing: "No channels yet". */
	title: ComponentChildren;
	/** What it is for, or how to add one. */
	children?: ComponentChildren;
	/** The button that fills the view, or the cards of a first choice. */
	action?: ComponentChildren;
	/** Inside a section, a card or a list: one quiet line, like their text, instead of a centred block. */
	compact?: boolean;
	className?: string;
}

export function EmptyState({ icon, title, children, action, compact, className, ...rest }: EmptyStateProps): VNode {
	return (
		<div {...rest} className={classNames("an-empty", compact && "an-empty--compact", className)}>
			{icon && !compact ? <Icon name={icon} size="lg" /> : null}
			<div className="an-empty__title">{title}</div>
			{children ? <div className="an-empty__text">{children}</div> : null}
			{action ? <div className="an-empty__action">{action}</div> : null}
		</div>
	);
}

interface LoadingProps extends RootProps {
	/** Say what is loading when it takes more than a second. */
	label?: ComponentChildren;
	/** Centres it in the empty view instead of putting it on a line. */
	block?: boolean;
	className?: string;
}

export function Loading({ label = t("common:status.loading"), block, className, ...rest }: LoadingProps): VNode {
	return (
		<div {...rest} role="status" className={classNames("an-loading", block && "an-loading--block", className)}>
			<Spinner />
			<span>{label}</span>
		</div>
	);
}
