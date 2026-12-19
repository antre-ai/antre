import type { ComponentChildren, VNode } from "preact";
import { useId } from "preact/hooks";
import { PageHeader } from "./Card";
import { classNames } from "./class-names";
import { keepFocus } from "./kept-focus";
import type { RootProps } from "./root-props";

interface PageProps extends RootProps {
	/** `narrow` for a form, `full` for what needs the whole width: logs, a terminal. */
	width?: "narrow" | "normal" | "full";
	/** The page scrolls by itself, beside a menu or under a bar, and is at least as high as its place. */
	scrolls?: boolean;
	/** Draws the `PageHeader`. Write one yourself for a way back. */
	title?: ComponentChildren;
	subtitle?: ComponentChildren;
	actions?: ComponentChildren;
	className?: string;
	children?: ComponentChildren;
}

/**
 * The frame of a page: its margins, its width and the space between its parts. Keeps the focus in it when what has it
 * goes away (`kept-focus.ts`).
 */
export function Page({
	width = "normal",
	scrolls,
	title,
	subtitle,
	actions,
	className,
	children,
	...rest
}: PageProps): VNode {
	const page = (
		<div
			{...(scrolls ? undefined : rest)}
			ref={keepFocus}
			className={classNames("an-page", width !== "normal" && `an-page--${width}`, className)}
		>
			{title ? <PageHeader title={title} subtitle={subtitle} actions={actions} /> : null}
			{children}
		</div>
	);
	if (!scrolls) return page;
	return (
		<div {...rest} className="an-page-scroll">
			{page}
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
