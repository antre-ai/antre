import type { ComponentChildren, VNode } from "preact";
import { classNames } from "./class-names";
import { useFieldGroup } from "./Field";
import { useUniqueId } from "./hooks";
import { Icon, type IconName } from "./Icon";
import type { RootProps } from "./root-props";
import { type Activation, rovingGroup } from "./roving";
import { Spinner } from "./Spinner";

export interface Choice<Value extends string> {
	value: Value;
	title: string;
	/** One line, read as the description of the card. */
	meta?: ComponentChildren;
	/** An icon of the set, or a drawn one such as a brand logo. */
	icon?: IconName | VNode;
	badges?: ComponentChildren;
	disabled?: boolean;
	/** Why it cannot be picked for now, under its description: the card keeps its place in the keyboard order. */
	disabledReason?: ComponentChildren;
	/** The choice is being applied: it ignores clicks, and so do the others when only one can be picked. */
	busy?: boolean;
	"data-testid"?: string;
}

interface ChoiceCardsBase<Value extends string> extends Omit<RootProps, "onKeyDown"> {
	/** Names the group for screen readers. Leave it out inside a `Field`, whose label names it. */
	label?: string;
	options: ReadonlyArray<Choice<Value>>;
	/**
	 * `list` puts one card per line, for long titles or many choices. `compact` keeps two or three choices
	 * of one word or two on one line, on a phone too, with the icon over the title there.
	 */
	layout?: "grid" | "list" | "compact";
	disabled?: boolean;
	/** Placement only. */
	className?: string;
}

interface ChoiceCardProps {
	choice: Choice<string>;
	/** None for a card that acts as a button. */
	role?: "radio" | "checkbox";
	selected?: boolean;
	disabled: boolean;
	/** Ignores clicks but keeps the focus, while a choice is applied. */
	blocked?: boolean;
	tabIndex?: number;
	onSelect: () => void;
}

function ChoiceCard({
	choice,
	role,
	selected,
	disabled,
	blocked = choice.busy,
	tabIndex,
	onSelect,
}: ChoiceCardProps): VNode {
	const id = useUniqueId();
	const { busy, disabledReason, meta, badges } = choice;
	const described = [meta && `${id}-meta`, badges && `${id}-badges`, disabledReason && `${id}-reason`].filter(Boolean);
	const waits = blocked || !!disabledReason;
	return (
		<button
			type="button"
			{...(role && { role, "aria-checked": selected })}
			aria-labelledby={`${id}-title`}
			aria-describedby={described.join(" ") || undefined}
			aria-busy={busy || undefined}
			aria-disabled={waits || undefined}
			disabled={disabled}
			tabIndex={tabIndex}
			data-value={choice.value}
			data-testid={choice["data-testid"]}
			className={classNames("an-choice", selected && "is-selected", !!disabledReason && "is-disabled")}
			onClick={waits ? undefined : onSelect}
		>
			<span className="an-choice__title">
				{busy ? <Spinner /> : typeof choice.icon === "string" ? <Icon name={choice.icon} /> : choice.icon}
				<span id={`${id}-title`}>{choice.title}</span>
			</span>
			{meta ? (
				<span className="an-choice__meta" id={`${id}-meta`}>
					{meta}
				</span>
			) : null}
			{badges ? (
				<span className="an-choice__badges" id={`${id}-badges`}>
					{badges}
				</span>
			) : null}
			{disabledReason ? (
				<span className="an-choice__reason" id={`${id}-reason`}>
					{disabledReason}
				</span>
			) : null}
			{selected === undefined ? null : (
				<span className="an-choice__tick" aria-hidden="true">
					<Icon name="check" size="sm" />
				</span>
			)}
		</button>
	);
}

function groupClass(layout: ChoiceCardsBase<string>["layout"], className?: string): string {
	return classNames("an-choices", layout && layout !== "grid" && `an-choices--${layout}`, className);
}

export interface ChoiceCardsProps<Value extends string> extends ChoiceCardsBase<Value> {
	value: Value | null;
	onChange: (value: Value) => void;
	/** `manual` when a choice acts at once and an arrow key must not trigger it. */
	activation?: Activation;
}

/** One choice among up to a dozen options that need a line of explanation. */
export function ChoiceCards<Value extends string>({
	label,
	options,
	value,
	onChange,
	activation,
	layout,
	disabled = false,
	className,
	...rest
}: ChoiceCardsProps<Value>): VNode {
	const naming = useFieldGroup(label);
	const blocked = options.some((option) => option.busy);
	const group = rovingGroup({
		items: options,
		current: value,
		onReach: onChange,
		activation: blocked ? "manual" : activation,
		axis: "both",
	});
	return (
		<div {...naming} {...rest} role="radiogroup" className={groupClass(layout, className)} onKeyDown={group.onKeyDown}>
			{options.map((option) => (
				<ChoiceCard
					key={option.value}
					choice={option}
					role="radio"
					selected={option.value === value}
					disabled={disabled || !!option.disabled}
					blocked={blocked}
					tabIndex={group.tabIndex(option.value)}
					onSelect={() => onChange(option.value)}
				/>
			))}
		</div>
	);
}

export interface MultiChoiceCardsProps<Value extends string> extends ChoiceCardsBase<Value> {
	values: ReadonlyArray<Value>;
	/** Gets the new selection, and the value that was just turned on or off. */
	onChange: (values: Value[], toggled: Value) => void;
}

/** Several choices, shown like `ChoiceCards`. */
export function MultiChoiceCards<Value extends string>({
	label,
	options,
	values,
	onChange,
	layout,
	disabled = false,
	className,
	...rest
}: MultiChoiceCardsProps<Value>): VNode {
	const { "aria-invalid": _invalid, ...naming } = useFieldGroup(label);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a <fieldset> cannot be a grid container in every engine the desktop app uses.
		<div {...naming} {...rest} role="group" className={groupClass(layout, className)}>
			{options.map(({ value, ...option }) => {
				const selected = values.includes(value);
				return (
					<ChoiceCard
						key={value}
						choice={{ ...option, value }}
						role="checkbox"
						selected={selected}
						disabled={disabled || !!option.disabled}
						onSelect={() => onChange(selected ? values.filter((kept) => kept !== value) : [...values, value], value)}
					/>
				);
			})}
		</div>
	);
}

export interface ActionCardsProps<Value extends string> extends ChoiceCardsBase<Value> {
	onSelect: (value: Value) => void;
}

/** A list of ways to go on, such as the kinds of channel to add: a click acts, nothing stays selected. */
export function ActionCards<Value extends string>({
	label,
	options,
	onSelect,
	layout,
	disabled = false,
	className,
	...rest
}: ActionCardsProps<Value>): VNode {
	const { "aria-invalid": _invalid, ...naming } = useFieldGroup(label);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a <fieldset> cannot be a grid container in every engine the desktop app uses.
		<div {...naming} {...rest} role="group" className={groupClass(layout, className)}>
			{options.map((option) => (
				<ChoiceCard
					key={option.value}
					choice={option}
					disabled={disabled || !!option.disabled}
					onSelect={() => onSelect(option.value)}
				/>
			))}
		</div>
	);
}
