import {
	type ComponentChildren,
	type ComponentProps,
	cloneElement,
	isValidElement,
	toChildArray,
	type VNode,
} from "preact";
import { type LinkAttributes, newTabAttributes } from "./Button";
import { classNames } from "./class-names";
import { Icon } from "./Icon";
import { plainText } from "./plain-text";
import { tipAttributes } from "./Tooltip";

export interface ExternalLinkProps
	extends Omit<ComponentProps<"a">, "class" | "className" | "href" | "target" | "rel"> {
	href: string;
	/** Tooltip that says more than the text. */
	title?: string;
	/** Placement only. */
	className?: string;
}

/** The arrow holds on to the last letter: alone on the next line it would belong to nothing. */
function withArrow(children: ComponentChildren): ComponentChildren {
	const parts = toChildArray(children);
	const last = parts.pop();
	if (isValidElement(last) && typeof last.type === "string") {
		return [...parts, cloneElement(last, undefined, withArrow(last.props.children))];
	}
	const letters = typeof last === "string" ? [...last] : [];
	const held = letters.pop() ?? last;
	return (
		<>
			{parts}
			{letters.join("")}
			<span className="an-link__end">
				{held}
				<Icon name="external" size="sm" />
			</span>
		</>
	);
}

/** A link inside a text that leaves the app. It opens in a new tab, and its arrow says so. */
export function ExternalLink({ title, className, children, ...rest }: ExternalLinkProps): VNode {
	return (
		<a
			{...tipAttributes(title, plainText(children))}
			{...newTabAttributes()}
			{...(rest as LinkAttributes)}
			className={classNames("an-link", className)}
		>
			{withArrow(children)}
		</a>
	);
}
