import type { ComponentChildren, VNode } from "preact";
import { Badge } from "../../../../components/ui/Badge";

interface SectionProps {
	title: string;
	count?: number;
	/** At the end of the title line. */
	action?: ComponentChildren;
	children: ComponentChildren;
}

/** A part of the Git view: staged files, changes, the pull request. */
export function Section({ title, count, action, children }: SectionProps): VNode {
	return (
		<section className="side-section" aria-label={title}>
			<div className="side-section__head">
				<h3 className="side-section__title">{title}</h3>
				{count === undefined ? null : <Badge size="sm">{count}</Badge>}
				{action ? <div className="ml-auto">{action}</div> : null}
			</div>
			{children}
		</section>
	);
}

/** A list inside a `Section`, under its own heading. */
export function SubSection({ title, children }: Pick<SectionProps, "title" | "children">): VNode {
	return (
		<div className="side-subsection">
			<h4 className="side-subsection__title">{title}</h4>
			{children}
		</div>
	);
}
