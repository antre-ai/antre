import type { ComponentProps, VNode } from "preact";
import { type LinkAttributes, newTabAttributes } from "./Button";
import { classNames } from "./class-names";
import { Icon } from "./Icon";

export interface ExternalLinkProps
	extends Omit<ComponentProps<"a">, "class" | "className" | "href" | "target" | "rel"> {
	href: string;
	/** Placement only. */
	className?: string;
}

/** A link inside a text that leaves the app. It opens in a new tab, and its arrow says so. */
export function ExternalLink({ className, children, ...rest }: ExternalLinkProps): VNode {
	return (
		<a {...newTabAttributes()} {...(rest as LinkAttributes)} className={classNames("an-link", className)}>
			{children}
			<Icon name="external" size="sm" />
		</a>
	);
}
