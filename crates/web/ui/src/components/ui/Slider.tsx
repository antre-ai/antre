import type { ComponentProps, VNode } from "preact";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useControlRef } from "./hooks";

export interface SliderProps
	extends Omit<
			ComponentProps<"input">,
			"type" | "value" | "onInput" | "onChange" | "class" | "className" | "role" | "size" | "icon" | keyof ControlProps
		>,
		ControlProps {
	value: number;
	/** At each step of the handle. */
	onInput: (value: number) => void;
	/** Says a value in words, beside the bar and for screen readers: "40 %". */
	valueText?: (value: number) => string;
	/** Placement only. */
	className?: string;
}

/** A value where about right is enough. For an exact one, use a number field. */
export function Slider({
	value,
	onInput,
	valueText = String,
	className,
	id,
	required,
	invalid,
	"aria-describedby": describedBy,
	focusOnMount,
	ref,
	...rest
}: SliderProps): VNode {
	const [, controlRef] = useControlRef(ref, focusOnMount);
	const { required: _required, ...control } = useFieldControl({
		id,
		required,
		invalid,
		"aria-describedby": describedBy,
	});
	const text = valueText(value);
	return (
		<div className={classNames("an-slider", className)}>
			<input
				{...rest}
				{...control}
				ref={controlRef}
				type="range"
				value={value}
				aria-valuetext={text}
				onInput={(event) => onInput(Number(targetValue(event)))}
			/>
			<span className="an-slider__value" aria-hidden="true">
				{text}
			</span>
		</div>
	);
}

export interface SliderFieldProps extends Omit<SliderProps, keyof FieldTextProps>, FieldTextProps {}

export function SliderField(props: SliderFieldProps): VNode {
	const [field, slider] = splitFieldProps(props);
	return (
		<Field {...field}>
			<Slider {...slider} />
		</Field>
	);
}
