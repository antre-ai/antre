// Checkbox, switch and radio: native inputs with the Antre look, so the
// keyboard, forms and screen readers work as everywhere else.

import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { targetChecked } from "../../typed-events";
import { ignore } from "./blocked";
import { classNames } from "./class-names";
import { useRedraw, useUniqueId } from "./hooks";
import type { RootProps } from "./root-props";

interface OptionTextProps {
	/** Beside the control, and part of its click area. */
	label: ComponentChildren;
	hint?: ComponentChildren;
	/** The label is for screen readers only, for a control in a table cell or a row that already names it. */
	hideLabel?: boolean;
	/** The change is being applied: ignores clicks and keeps the focus, which `disabled` would drop. */
	busy?: boolean;
	/** Placement only. */
	className?: string;
}

function busyAttributes(busy: boolean | undefined) {
	return busy ? ({ "aria-busy": true, "aria-disabled": true, onClick: ignore } as const) : {};
}

type NativeProps = Omit<
	ComponentProps<"input">,
	"type" | "checked" | "onChange" | "label" | "class" | "className" | "role" | "ref" | "size" | "id"
>;

interface OptionRowProps extends Omit<OptionTextProps, "busy"> {
	id: string;
	disabled?: boolean;
	/** The control goes after the text: settings rows with a switch. */
	controlLast?: boolean;
	children: VNode;
}

function OptionRow({ id, label, hint, hideLabel, className, disabled, controlLast, children }: OptionRowProps): VNode {
	if (hideLabel) {
		return (
			<span className={classNames("an-option", className)}>
				{children}
				<span className="sr-only">
					<span id={`${id}-label`}>{label}</span>
					{hint ? <span id={`${id}-hint`}>{hint}</span> : null}
				</span>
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
		</span>
	);
	return (
		<label
			htmlFor={id}
			className={classNames("an-option", controlLast && "an-option--end", disabled && "is-disabled", className)}
		>
			{controlLast ? text : children}
			{controlLast ? children : text}
		</label>
	);
}

/** The hint sits in the `<label>` to be clickable, but is a description: not part of the name. */
function textIds(id: string, hint: ComponentChildren): { "aria-labelledby": string; "aria-describedby"?: string } {
	return { "aria-labelledby": `${id}-label`, "aria-describedby": hint ? `${id}-hint` : undefined };
}

export interface CheckboxProps extends NativeProps, OptionTextProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** Some, not all, of what the box stands for is checked. */
	indeterminate?: boolean;
	id?: string;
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
	className,
	id,
	...rest
}: CheckboxProps): VNode {
	const generatedId = useUniqueId();
	const controlId = id ?? generatedId;
	const redraw = useRedraw();
	const ref = useRef<HTMLInputElement>(null);
	// After each render: a click clears it in the browser even when the prop stays.
	useEffect(() => {
		if (ref.current) ref.current.indeterminate = indeterminate;
	});
	return (
		<OptionRow {...{ id: controlId, label, hint, hideLabel, className, disabled: !!rest.disabled }}>
			<input
				{...textIds(controlId, hint)}
				{...rest}
				{...busyAttributes(busy)}
				ref={ref}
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
	className,
	id,
	...rest
}: SwitchProps): VNode {
	const generatedId = useUniqueId();
	const controlId = id ?? generatedId;
	const redraw = useRedraw();
	const native = { ...textIds(controlId, hint), ...rest, ...busyAttributes(busy), role: "switch" } as const;
	return (
		<OptionRow
			{...{ id: controlId, label, hint, hideLabel, className, disabled: !!rest.disabled, controlLast: side === "end" }}
		>
			<input
				{...native}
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
	return (
		<fieldset {...rest} className={classNames("an-fieldset", className)} disabled={disabled}>
			<legend className={hideLabel ? "sr-only" : "an-label"}>{label}</legend>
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
								disabled={option.disabled}
								{...textIds(id, option.hint)}
								{...busyAttributes(busy)}
								onChange={() => {
									onChange(option.value);
									redraw();
								}}
							/>
						</OptionRow>
					);
				})}
			</div>
		</fieldset>
	);
}
