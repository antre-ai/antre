import type { VNode } from "preact";
import { classNames } from "./class-names";
import { useFieldGroup } from "./Field";
import { Icon, type IconName } from "./Icon";
import type { RootProps } from "./root-props";
import { type Activation, rovingGroup } from "./roving";
import { tipAttributes } from "./Tooltip";

export interface SegmentedOption<Value extends string> {
	value: Value;
	label: string;
	icon?: IconName;
	/** Shows the icon alone; the label becomes the accessible name and the tooltip. */
	iconOnly?: boolean;
	disabled?: boolean;
	/** Why it cannot be picked for now: the arrows still stop on it, and its tooltip says why, on a tap too. */
	disabledReason?: string;
	/** Tooltip when it should say more than the label. */
	title?: string;
}

export interface SegmentedProps<Value extends string> extends RootProps {
	/** What is being switched, for screen readers. Leave it out inside a `Field`, whose label names it. */
	label?: string;
	value: Value;
	onChange: (value: Value) => void;
	options: ReadonlyArray<SegmentedOption<Value>>;
	size?: "sm" | "md";
	/** `manual` when a choice is costly or changes who has access: the arrows then only move. */
	activation?: Activation;
	disabled?: boolean;
	/** The choice is being applied: ignores clicks and keeps the focus. */
	busy?: boolean;
	/** Placement only. */
	className?: string;
}

/** Two to four exclusive modes of the same view, such as the theme. Applies at once. */
export function Segmented<Value extends string>({
	label,
	value,
	onChange,
	options,
	size = "md",
	activation,
	disabled = false,
	busy,
	className,
	...rest
}: SegmentedProps<Value>): VNode {
	const naming = useFieldGroup(label);
	const pick = (picked: Value): void => {
		if (!busy) onChange(picked);
	};
	const group = rovingGroup({ items: options, current: value, onReach: pick, activation, axis: "both" });
	return (
		<div
			{...naming}
			{...rest}
			role="radiogroup"
			aria-busy={busy || undefined}
			className={classNames("an-segment", size === "sm" && "an-segment--sm", className)}
			onKeyDown={group.onKeyDown}
		>
			<div className="an-segment__row">
				{options.map((option) => {
					const active = option.value === value;
					const { disabledReason } = option;
					const tip = disabledReason ?? option.title ?? (option.iconOnly ? option.label : undefined);
					return (
						// biome-ignore lint/a11y/useSemanticElements: a radio input cannot hold an icon, nor move without picking.
						<button
							key={option.value}
							type="button"
							role="radio"
							aria-checked={active}
							aria-label={option.iconOnly ? option.label : undefined}
							{...tipAttributes(tip, option.label)}
							data-value={option.value}
							aria-disabled={busy || !!disabledReason || undefined}
							disabled={disabled || option.disabled}
							tabIndex={group.tabIndex(option.value)}
							className={active ? "is-active" : undefined}
							onClick={disabledReason ? undefined : () => pick(option.value)}
						>
							{option.icon ? <Icon name={option.icon} size="sm" /> : null}
							{option.iconOnly ? null : option.label}
						</button>
					);
				})}
			</div>
		</div>
	);
}
