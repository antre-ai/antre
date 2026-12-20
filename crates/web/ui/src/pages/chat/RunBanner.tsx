// ── What the session runs on its own: a goal, a loop ────────

import type { ComponentChildren, VNode } from "preact";
import { Actions } from "../../components/ui/Card";
import { classNames } from "../../components/ui/class-names";
import { Icon, type IconName } from "../../components/ui/Icon";
import type { RootProps } from "../../components/ui/root-props";
import { cutTipAttributes } from "../../components/ui/Tooltip";

interface RunBannerProps extends RootProps<"section"> {
	icon: IconName;
	/** "Goal", "Loop". */
	name: string;
	/** What was asked, on one line. */
	text: string;
	/** A `Badge` for its state or its pace. */
	badge: VNode;
	/** Turns, runs, time left. */
	meta: ComponentChildren;
	actions: ComponentChildren;
	/** Heads the composer instead of standing above it. */
	attached?: boolean;
	/** What the last check said, the conditions set at the start. */
	children?: ComponentChildren;
}

export function RunBanner({ icon, name, text, badge, meta, actions, attached, children, ...rest }: RunBannerProps) {
	return (
		<section {...rest} className={classNames("run-banner", attached && "run-banner--attached")} aria-label={name}>
			<div className="run-banner-row">
				<Icon name={icon} className="run-banner-icon" />
				<span className="run-banner-name">{name}</span>
				<span className="run-banner-text" {...cutTipAttributes(text)}>
					{text}
				</span>
				<div className="run-banner-state">
					{badge}
					{meta}
				</div>
				<Actions>{actions}</Actions>
			</div>
			{children ? <div className="run-banner-details">{children}</div> : null}
		</section>
	);
}
