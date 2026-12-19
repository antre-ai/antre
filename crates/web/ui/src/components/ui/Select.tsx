import type { ComponentProps, VNode } from "preact";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useControlRef, useRedraw } from "./hooks";
import { Icon } from "./Icon";

export interface SelectOption<Value extends string = string> {
	value: Value;
	label: string;
	disabled?: boolean;
	/** Options sharing a group are listed under its name. */
	group?: string;
}

export interface SelectProps<Value extends string = string>
	extends Omit<
			ComponentProps<"select">,
			"onChange" | "value" | "size" | "multiple" | "role" | "class" | "className" | "children" | keyof ControlProps
		>,
		ControlProps {
	value: Value;
	onChange: (value: Value) => void;
	options: ReadonlyArray<SelectOption<Value>>;
	/** Shown while `value` matches no option. */
	placeholder?: string;
	size?: "sm" | "md";
	/** Placement only. */
	className?: string;
}

function renderOptions(options: ReadonlyArray<SelectOption>): VNode[] {
	const nodes: VNode[] = [];
	const drawn = new Set<string>();
	for (const option of options) {
		const { group } = option;
		if (!group) {
			nodes.push(<SelectItem key={option.value} option={option} />);
			continue;
		}
		if (drawn.has(group)) continue;
		drawn.add(group);
		nodes.push(
			<optgroup key={`group:${group}`} label={group}>
				{options
					.filter((member) => member.group === group)
					.map((member) => (
						<SelectItem key={member.value} option={member} />
					))}
			</optgroup>,
		);
	}
	return nodes;
}

function SelectItem({ option }: { option: SelectOption }): VNode {
	return (
		<option value={option.value} disabled={option.disabled}>
			{option.label}
		</option>
	);
}

/** The system's own list: best on phones. Use `ChoiceCards` for a few rich options, `Combobox` to search many. */
export function Select<Value extends string = string>({
	value,
	onChange,
	options,
	placeholder,
	size = "md",
	className,
	id,
	required,
	invalid,
	"aria-describedby": describedBy,
	focusOnMount,
	ref,
	...rest
}: SelectProps<Value>): VNode {
	const [, controlRef] = useControlRef(ref, focusOnMount);
	const control = useFieldControl({ id, required, invalid, "aria-describedby": describedBy });
	const redraw = useRedraw();
	const known = options.some((option) => option.value === value);
	return (
		<span className={classNames("an-select", className)}>
			<select
				{...rest}
				{...control}
				ref={controlRef}
				value={value}
				onChange={(event) => {
					onChange(targetValue(event) as Value);
					redraw();
				}}
				className={classNames("an-input", size === "sm" && "an-input--sm", !known && "is-placeholder")}
			>
				{known || placeholder === undefined ? null : (
					// The browser selects no disabled option by itself, and shows nothing when every option is.
					<option value={value} disabled selected>
						{placeholder}
					</option>
				)}
				{renderOptions(options)}
			</select>
			<Icon name="chevron-down" size="sm" />
		</span>
	);
}

export interface SelectFieldProps<Value extends string = string>
	extends Omit<SelectProps<Value>, keyof FieldTextProps>,
		FieldTextProps {}

export function SelectField<Value extends string = string>(props: SelectFieldProps<Value>): VNode {
	const [field, select] = splitFieldProps(props);
	return (
		<Field {...field}>
			<Select {...(select as SelectProps<Value>)} />
		</Field>
	);
}
