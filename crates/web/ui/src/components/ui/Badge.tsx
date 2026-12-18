import type { ComponentProps, VNode } from "preact";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";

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

export interface BadgeProps extends Omit<ComponentProps<"span">, "class" | "className" | "size" | "icon"> {
	tone?: Tone;
	/** `sm` inside a row of text. */
	size?: "sm" | "md";
	/** Border instead of a fill: versions, ids, kinds. */
	outline?: boolean;
	icon?: IconName;
	/** A dot before the text; `live` pulses, for a running agent. */
	dot?: boolean | "live";
	/** Placement only. */
	className?: string;
}

/** One or two words of status beside a name. Never a button: that is a `Chip`. */
export function Badge({ tone = "neutral", size, outline, icon, dot, className, children, ...rest }: BadgeProps): VNode {
	return (
		<span
			{...rest}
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
	tone?: Tone;
	live?: boolean;
	/** Needed when no text beside the dot says the same thing. */
	label?: string;
}

export function StatusDot({ tone = "neutral", live, label, ...rest }: StatusDotProps): VNode {
	const className = classNames("an-dot", TONE_CLASS[tone] && `an-dot--${TONE_CLASS[tone]}`, live && "an-dot--live");
	return label ? (
		<span {...rest} className={className} role="img" aria-label={label} title={label} />
	) : (
		<span {...rest} className={className} aria-hidden="true" />
	);
}
