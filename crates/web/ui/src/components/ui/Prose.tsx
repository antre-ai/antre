import type { ComponentChildren, VNode } from "preact";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

interface ProseProps extends RootProps {
	/** For a side panel or a preview. */
	size?: "sm" | "md";
	className?: string;
	children: ComponentChildren;
}

/** Text written by the agent or a person, from Markdown: its paragraphs, lists, tables and code. */
export function Prose({ size = "md", className, children, ...rest }: ProseProps): VNode {
	return (
		<div {...rest} className={classNames("an-prose", size === "sm" && "an-prose--sm", className)}>
			{children}
		</div>
	);
}
