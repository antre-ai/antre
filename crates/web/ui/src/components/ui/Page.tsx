import type { ComponentChildren, VNode } from "preact";
import { useId } from "preact/hooks";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

interface PageProps extends RootProps {
	/** `narrow` for a form, `full` for what needs the whole width: logs, a terminal. */
	width?: "narrow" | "normal" | "full";
	className?: string;
	children: ComponentChildren;
}

/** The frame of a page: its margins, its width and the space between its parts. Starts with a `PageHeader`. */
export function Page({ width = "normal", className, children, ...rest }: PageProps): VNode {
	return (
		<div {...rest} className={classNames("an-page", width !== "normal" && `an-page--${width}`, className)}>
			{children}
		</div>
	);
}

interface SectionProps extends Omit<RootProps, "title"> {
	title: ComponentChildren;
	/** What the section is for, in one or two sentences. */
	hint?: ComponentChildren;
	actions?: ComponentChildren;
	className?: string;
	children?: ComponentChildren;
}

/** A titled part of a page, on the page itself: use a `Card` for one thing among others. */
export function Section({ title, hint, actions, className, children, ...rest }: SectionProps): VNode {
	const titleId = useId();
	return (
		<section aria-labelledby={titleId} {...rest} className={classNames("an-section", className)}>
			<div className="an-section__head">
				<div className="an-grow">
					<h3 id={titleId} className="an-h">
						{title}
					</h3>
					{hint ? <p className="an-hint">{hint}</p> : null}
				</div>
				{actions ? <div className="an-actions">{actions}</div> : null}
			</div>
			{children}
		</section>
	);
}
