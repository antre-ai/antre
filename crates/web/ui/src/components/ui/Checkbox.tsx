// Checkbox, switch and radio: native inputs with the Antre look, so the
// keyboard, forms and screen readers work as everywhere else.

import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { useEffect } from "preact/hooks";
import { targetChecked } from "../../typed-events";
import { type BlockedProps, blockedAttributes } from "./blocked";
import { classNames } from "./class-names";
import { useControlRef, useRedraw, useUniqueId } from "./hooks";
import type { RootProps } from "./root-props";
import { tipAttributes } from "./Tooltip";

/** `busy`: the change is being applied. Like a reason, it keeps the focus, which `disabled` would drop. */
interface OptionTextProps extends BlockedProps {
	/** Beside the control, and part of its click area. */
	label: ComponentChildren;
	hint?: ComponentChildren;
	/** The label is for screen readers only, for a control in a table cell or a row that already names it. */
	hideLabel?: boolean;
	/** Placement only. */
	className?: string;
}

/** The reason is the tooltip of the box, and shows too when a finger taps the box or its label. */
function optionAttributes({ busy, disabledReason }: BlockedProps) {
	return { ...tipAttributes(disabledReason), ...blockedAttributes({ busy, disabledReason }) };
}

type NativeProps = Omit<
	ComponentProps<"input">,
	"type" | "checked" | "onChange" | "label" | "class" | "className" | "role" | "size" | "id"
>;

interface OptionRowProps extends Omit<OptionTextProps, "busy"> {
	id: string;
	disabled?: boolean;
	/** The control goes after the text: settings rows with a switch. */
	controlLast?: boolean;
	children: VNode;
}

function OptionRow({
	id,
	label,
	hint,
	disabledReason,
	hideLabel,
	className,
	disabled,
	controlLast,
	children,
}: OptionRowProps): VNode {
	const reason = disabledReason ? (
		<span className="sr-only" id={`${id}-reason`}>
			{disabledReason}
		</span>
	) : null;
	if (hideLabel) {
		return (
			<span className={classNames("an-option", className)}>
				{children}
				<span className="sr-only">
					<span id={`${id}-label`}>{label}</span>
					{hint ? <span id={`${id}-hint`}>{hint}</span> : null}
				</span>
				{reason}
			</span>
		);
	}
	const text = (
		<span className="an-option__text">
			<span className="an-option__label" id={`${id}-label`}>
				{label}
			</span>
			{hint ? (
				<span className="an-hint" id={`${id}-hint`}>
					{hint}
				</span>
			) : null}
			{reason}
		</span>
	);
	return (
		<label
			htmlFor={id}
			className={classNames(
				"an-option",
				controlLast && "an-option--end",
				(disabled || disabledReason) && "is-disabled",
				className,
			)}
		>
			{controlLast ? text : children}
			{controlLast ? children : text}
		</label>
	);
}

/**
 * The hint sits in the `<label>` to be clickable, but is a description: not part of the name. The reason too, in an
 * element of its own, as the `aria-description` of its tooltip is not read beside `aria-describedby`.
 */
function textIds(
	id: string,
	hint: ComponentChildren,
	disabledReason?: string,
): { "aria-labelledby": string; "aria-describedby"?: string } {
	const described = classNames(!!hint && `${id}-hint`, !!disabledReason && `${id}-reason`);
	return { "aria-labelledby": `${id}-label`, "aria-describedby": described || undefined };
}

export interface CheckboxProps extends NativeProps, OptionTextProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** Some, not all, of what the box stands for is checked. */
	indeterminate?: boolean;
	id?: string;
	/** Takes the focus once it is drawn. */
	focusOnMount?: boolean;
}

/** Picks items, or agrees to something that is saved later. `Switch` is for what applies at once. */
export function Checkbox({
	checked,
	onChange,
	indeterminate = false,
	label,
	hint,
	hideLabel,
	busy,
	disabledReason,
	className,
	id,
	focusOnMount,
	ref: given,
	...rest
}: CheckboxProps): VNode {
	const generatedId = useUniqueId();
	const controlId = id ?? generatedId;
	const redraw = useRedraw();
	const [ref, controlRef] = useControlRef(given, focusOnMount);
	// After each render: a click clears it in the browser even when the prop stays.
	useEffect(() => {
		if (ref.current) ref.current.indeterminate = indeterminate;
	});
	return (
		<OptionRow {...{ id: controlId, label, hint, disabledReason, hideLabel, className, disabled: !!rest.disabled }}>
			<input
				{...textIds(controlId, hint, disabledReason)}
				{...rest}
				{...optionAttributes({ busy, disabledReason })}
				ref={controlRef}
				id={controlId}
				type="checkbox"
				className="an-check"
				checked={checked}
				onChange={(event) => {
					onChange(targetChecked(event));
					redraw();
				}}
			/>
		</OptionRow>
	);
}

export interface SwitchProps extends NativeProps, OptionTextProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** `end` (default) puts the switch at the end of the row, as in settings. */
	side?: "start" | "end";
	id?: string;
	/** Takes the focus once it is drawn. */
	focusOnMount?: boolean;
}

/** Turns a setting on or off; applies at once, with no Save button. */
export function Switch({
	checked,
	onChange,
	side = "end",
	label,
	hint,
	hideLabel,
	busy,
	disabledReason,
	className,
	id,
	focusOnMount,
	ref,
	...rest
}: SwitchProps): VNode {
	const [, controlRef] = useControlRef(ref, focusOnMount);
	const generatedId = useUniqueId();
	const controlId = id ?? generatedId;
	const redraw = useRedraw();
	const native = {
		...textIds(controlId, hint, disabledReason),
		...rest,
		...optionAttributes({ busy, disabledReason }),
		role: "switch",
	} as const;
	const disabled = !!rest.disabled;
	return (
		<OptionRow
			{...{ id: controlId, label, hint, disabledReason, hideLabel, className, disabled, controlLast: side === "end" }}
		>
			<input
				{...native}
				ref={controlRef}
				id={controlId}
				type="checkbox"
				className="an-switch"
				checked={checked}
				onChange={(event) => {
					onChange(targetChecked(event));
					redraw();
				}}
			/>
		</OptionRow>
	);
}

export interface RadioOption<Value extends string> {
	value: Value;
	label: ComponentChildren;
	hint?: ComponentChildren;
	disabled?: boolean;
}

export interface RadioGroupProps<Value extends string> extends RootProps<"fieldset"> {
	/** What the options answer. */
	label: ComponentChildren;
	hideLabel?: boolean;
	/** `start` puts it on the line of the options, where it wraps before them. */
	labelSide?: "top" | "start";
	/** One line under the options. */
	hint?: ComponentChildren;
	/** Replaces the hint. Says what is wrong and what to do. */
	error?: ComponentChildren;
	required?: boolean;
	value: Value;
	onChange: (value: Value) => void;
	options: ReadonlyArray<RadioOption<Value>>;
	/** Side by side, for options of one or two words. */
	inline?: boolean;
	disabled?: boolean;
	/** The choice is being applied: ignores clicks and keeps the focus. */
	busy?: boolean;
	className?: string;
}

/** One choice among a few short options. With a description or a badge on each, use `ChoiceCards`. */
export function RadioGroup<Value extends string>({
	label,
	hideLabel,
	labelSide = "top",
	hint,
	error,
	required,
	value,
	onChange,
	options,
	inline,
	disabled,
	busy,
	className,
	...rest
}: RadioGroupProps<Value>): VNode {
	const name = useUniqueId();
	const redraw = useRedraw();
	const note = error || hint;
	const legend = hideLabel ? "sr-only" : classNames("an-label", required && "is-required");
	return (
		<fieldset
			{...rest}
			className={classNames("an-fieldset", labelSide === "start" && "an-fieldset--title-start", className)}
			aria-describedby={note ? `${name}-note` : undefined}
			aria-invalid={error ? "true" : undefined}
			disabled={disabled}
		>
			<legend className={legend}>{label}</legend>
			<div className={classNames("an-options", inline && "an-options--inline")}>
				{options.map((option) => {
					const id = `${name}-${option.value}`;
					return (
						<OptionRow
							key={option.value}
							{...{ id, label: option.label, hint: option.hint, disabled: disabled || option.disabled }}
						>
							<input
								id={id}
								type="radio"
								name={name}
								value={option.value}
								className="an-radio"
								checked={option.value === value}
								required={required}
								disabled={option.disabled}
								{...textIds(id, option.hint)}
								{...blockedAttributes({ busy })}
								onChange={() => {
									onChange(option.value);
									redraw();
								}}
							/>
						</OptionRow>
					);
				})}
			</div>
			<div id={`${name}-note`} className={classNames("an-hint", !!error && "is-error")} aria-live="polite">
				{note}
			</div>
		</fieldset>
	);
}
