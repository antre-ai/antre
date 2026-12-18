import type { ComponentChildren, VNode } from "preact";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

interface ProgressProps extends RootProps {
	/** What is progressing; shown above the bar unless `hideLabel`. */
	label: string;
	hideLabel?: boolean;
	/** 0 to 100; omit it while the amount is unknown. */
	value?: number;
	/** At the end of the label line: "42 %", "1.2 of 4 GB". */
	detail?: ComponentChildren;
	tone?: "default" | "warn" | "error";
	className?: string;
}

/** Work with a known or unknown end, and shares of a limit. */
export function Progress({
	label,
	hideLabel,
	value,
	detail,
	tone = "default",
	className,
	...rest
}: ProgressProps): VNode {
	const known = value !== undefined && Number.isFinite(value);
	const percent = known ? Math.min(100, Math.max(0, value)) : undefined;
	return (
		<div {...rest} className={classNames("an-progress", className)}>
			{hideLabel && !detail ? null : (
				<div className="an-progress__head">
					{hideLabel ? null : <span>{label}</span>}
					{detail ? <span className="an-progress__detail">{detail}</span> : null}
				</div>
			)}
			<div
				role="progressbar"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent === undefined ? undefined : Math.round(percent)}
				className={classNames("an-bar", tone !== "default" && `an-bar--${tone}`, !known && "is-unknown")}
			>
				<span style={percent === undefined ? undefined : { width: `${percent}%` }} />
			</div>
		</div>
	);
}
