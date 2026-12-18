import type { ComponentChildren, VNode } from "preact";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

interface DisclosureProps extends Omit<RootProps<"details">, "open"> {
	label: ComponentChildren;
	/** Open at first; the reader takes over from there. */
	defaultOpen?: boolean;
	onToggle?: (open: boolean) => void;
	className?: string;
	children: ComponentChildren;
}

/** Advanced settings or details that most people can skip. */
export function Disclosure({ label, defaultOpen, onToggle, className, children, ...rest }: DisclosureProps): VNode {
	return (
		<details
			{...rest}
			className={classNames("an-disclosure", className)}
			open={defaultOpen}
			onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
		>
			<summary>{label}</summary>
			<div className="an-disclosure__body">{children}</div>
		</details>
	);
}
