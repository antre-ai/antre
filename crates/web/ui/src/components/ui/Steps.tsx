import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { classNames } from "./class-names";
import { Icon } from "./Icon";
import type { RootProps } from "./root-props";
import { tipAttributes } from "./Tooltip";

interface StepsProps extends RootProps<"ol"> {
	/** One instruction each, without its number. */
	steps: readonly ComponentChildren[];
	/** Placement only. */
	className?: string;
}

/** Instructions to follow in order, such as how to get a token. */
export function Steps({ steps, className, ...rest }: StepsProps): VNode {
	return (
		<ol {...rest} className={classNames("an-steps", className)}>
			{steps.map((step, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: instructions do not move.
				<li key={index}>{step}</li>
			))}
		</ol>
	);
}

interface StepperProps extends RootProps {
	/** Names the list for screen readers. */
	label: string;
	steps: readonly string[];
	/** Index of the step on screen. */
	current: number;
	/** Placement only. */
	className?: string;
}

/** Where the user is in a wizard. Only the current step shows its name, so that any number of them fits a phone. */
export function Stepper({ label, steps, current, className, ...rest }: StepperProps): VNode {
	return (
		<div {...rest} className={classNames("an-stepper", className)}>
			<ol aria-label={label}>
				{steps.map((step, index) => (
					<li
						key={step}
						className={index < current ? "is-done" : index === current ? "is-current" : undefined}
						aria-current={index === current ? "step" : undefined}
						{...tipAttributes(step, step)}
					>
						<span className="an-stepper__dot" aria-hidden="true">
							{index < current ? <Icon name="check" size="sm" /> : index + 1}
						</span>
						<span className="sr-only">{step}</span>
					</li>
				))}
			</ol>
			<div className="an-stepper__now" aria-hidden="true">
				<span>{t("common:stepper.position", { current: current + 1, total: steps.length })}</span>
				<strong>{steps[current]}</strong>
			</div>
		</div>
	);
}
