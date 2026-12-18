import type { ComponentChildren, VNode } from "preact";

/** A component: its name as in the code, then its states. */
export function Section({ name, children }: { name: string; children: ComponentChildren }): VNode {
	const id = name.toLowerCase().replace(/[^a-z]+/g, "-");
	return (
		<section id={id} className="g-section" aria-labelledby={`${id}-title`}>
			<h2 id={`${id}-title`}>{name}</h2>
			{children}
		</section>
	);
}

interface ShowProps {
	title: string;
	/** `row` for small things side by side, `stack` and `grid` for wide ones. */
	as?: "row" | "stack" | "grid";
	/** Everything in it has one height: checked by e2e/gallery/layout.spec.js. */
	sameHeight?: boolean;
	children: ComponentChildren;
}

export function Show({ title, as = "row", sameHeight, children }: ShowProps): VNode {
	return (
		<div className="g-show">
			<h3>{title}</h3>
			<div className={`g-${as}`} data-same-height={sameHeight}>
				{children}
			</div>
		</div>
	);
}
