import type { ComponentChildren, VNode } from "preact";
import { PageHeader } from "../../components/ui/Card";
import { Page } from "../../components/ui/Page";

interface SectionPageProps {
	title: ComponentChildren;
	subtitle?: ComponentChildren;
	/** `narrow` for a form. `full` takes the whole view, so that a frame in it can fill the height. */
	width?: "narrow" | "normal" | "full";
	"data-testid"?: string;
	children?: ComponentChildren;
}

/** The page of one settings section. It scrolls on its own, beside the settings menu. */
export function SectionPage({ title, subtitle, width = "normal", children, ...rest }: SectionPageProps): VNode {
	return (
		<div {...rest} className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			<Page width={width} className={width === "full" ? "min-h-full" : undefined}>
				<PageHeader title={title} subtitle={subtitle} />
				{children}
			</Page>
		</div>
	);
}
