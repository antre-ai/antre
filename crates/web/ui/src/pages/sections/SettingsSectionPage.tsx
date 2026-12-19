import type { ComponentChildren, VNode } from "preact";
import { PageHeader } from "../../components/ui/Card";
import { Page } from "../../components/ui/Page";

interface SettingsSectionPageProps {
	title: ComponentChildren;
	subtitle?: ComponentChildren;
	actions?: ComponentChildren;
	/** Settings are forms, so `narrow` by default; a table or long rows take `normal`. */
	width?: "narrow" | "normal" | "full";
	children?: ComponentChildren;
}

/** A settings page: it scrolls by itself, under the bar the phone layout puts on top. */
export function SettingsSectionPage({
	title,
	subtitle,
	actions,
	width = "narrow",
	children,
}: SettingsSectionPageProps): VNode {
	return (
		<div className="flex-1 min-w-0 overflow-y-auto">
			<Page width={width} className="min-h-full">
				<PageHeader title={title} subtitle={subtitle} actions={actions} />
				{children}
			</Page>
		</div>
	);
}
