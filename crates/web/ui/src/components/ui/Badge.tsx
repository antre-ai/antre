import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { plainText } from "./plain-text";
import { tipAttributes } from "./Tooltip";

/** `agent` is the lantern gold: only for an agent that is present and working. */
export type Tone = "neutral" | "ok" | "warn" | "error" | "info" | "accent" | "agent";

const TONE_CLASS: Record<Tone, string> = {
	neutral: "",
	ok: "ok",
	warn: "warn",
	error: "error",
	info: "info",
	accent: "lake",
	agent: "lantern",
};

export interface BadgeProps extends Omit<ComponentProps<"span">, "class" | "className" | "size" | "icon" | "title"> {
	tone?: Tone;
	/** `sm` inside a row of text. */
	size?: "sm" | "md";
	/** Border instead of a fill: versions, ids, kinds. */
	outline?: boolean;
	icon?: IconName;
	/** A dot before the text; `live` pulses, for a running agent. */
	dot?: boolean | "live";
	/** Tooltip that says more than the text. */
	title?: string;
	/** Placement only. */
	className?: string;
}

/** One or two words of status beside a name. Never a button: that is a `Chip`. */
export function Badge({
	tone = "neutral",
	size,
	outline,
	icon,
	dot,
	title,
	className,
	children,
	...rest
}: BadgeProps): VNode {
	return (
		<span
			{...rest}
			{...tipAttributes(title, plainText(children))}
			className={classNames(
				"an-badge",
				TONE_CLASS[tone] && `an-badge--${TONE_CLASS[tone]}`,
				outline && "an-badge--outline",
				size === "sm" && "an-badge--sm",
				className,
			)}
		>
			{icon ? <Icon name={icon} size="sm" /> : null}
			{dot ? <StatusDot tone={dot === "live" ? "agent" : tone} live={dot === "live"} /> : null}
			<span className="an-badge__label">{children}</span>
		</span>
	);
}

interface StatusDotProps
	extends Omit<ComponentProps<"span">, "class" | "className" | "children" | "label" | "role" | "title"> {
	/** `error` with `live` is a recording. */
	tone?: Tone;
	/** It goes on now: the dot pulses, in the colour of the agents unless `tone` gives another. */
	live?: boolean;
	/** Needed when no text beside the dot says the same thing. */
	label?: string;
	/**
	 * The state in words, after the dot: the two are one part that is read out when it changes. Draw it
	 * from the start, with an empty text until there is something to say.
	 */
	children?: ComponentChildren;
}

export function StatusDot({
	live,
	tone = live ? "agent" : "neutral",
	label,
	children,
	...rest
}: StatusDotProps): VNode {
	const className = classNames("an-dot", `an-dot--${TONE_CLASS[tone] || "neutral"}`, live && "an-dot--live");
	if (children !== undefined) {
		return (
			<span {...rest} role="status" className="an-status">
				{children ? (
					<>
						<span className={className} aria-hidden="true" />
						<span>{children}</span>
					</>
				) : null}
			</span>
		);
	}
	return label ? (
		<span {...rest} {...tipAttributes(label, label)} className={className} role="img" aria-label={label} />
	) : (
		<span {...rest} className={className} aria-hidden="true" />
	);
}
