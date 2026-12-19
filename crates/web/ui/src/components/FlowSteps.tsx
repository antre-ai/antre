import type { VNode } from "preact";
import { Fragment } from "preact";
import { Icon } from "./ui/Icon";

/** Who talks to whom, in one line: "Agent > Antre > External API". */
export function FlowSteps({ steps }: { steps: string[] }): VNode {
	return (
		<p className="flex flex-wrap items-center gap-x-2 gap-y-1 an-type-code-sm text-ink-strong">
			{steps.map((step, index) => (
				<Fragment key={step}>
					{index > 0 ? <Icon name="chevron-right" size="sm" className="text-lake" /> : null}
					<span>{step}</span>
				</Fragment>
			))}
		</p>
	);
}
