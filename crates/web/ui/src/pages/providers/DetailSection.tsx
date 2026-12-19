import type { ComponentChildren, VNode } from "preact";
import { Actions } from "../../components/ui/Card";

interface DetailSectionProps {
	title: string;
	hint?: string;
	/** Buttons of size `sm`, at the end of the title line. */
	actions?: ComponentChildren;
	"data-testid"?: string;
	children: ComponentChildren;
}

/** A part of an opened row: its title stays below the one of the row. */
export function DetailSection({ title, hint, actions, children, ...rest }: DetailSectionProps): VNode {
	return (
		<section {...rest} aria-label={title} className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<div className="min-w-0 flex-1 basis-60">
					<h3 className="text-label text-ink-strong">{title}</h3>
					{hint ? <p className="text-small text-ink-muted">{hint}</p> : null}
				</div>
				{actions ? <Actions>{actions}</Actions> : null}
			</div>
			{children}
		</section>
	);
}
