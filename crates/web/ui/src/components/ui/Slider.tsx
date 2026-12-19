import type { ComponentProps, VNode } from "preact";
import { useState } from "preact/hooks";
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
	/** While dragging. Leave it out when only the final value counts: the slider follows the handle by itself. */
	onInput?: (value: number) => void;
	/** Once, when the handle is let go: for what is saved at once. */
	onChange?: (value: number) => void;
	/** Says a value in words, beside the bar and for screen readers: "40 %". */
	valueText?: (value: number) => string;
	/** Placement only. */
	className?: string;
}

/** A value where about right is enough. For an exact one, use a number field. */
export function Slider({
	value,
	onInput,
	onChange,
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
	// The handle, while its owner still holds the value from before the drag.
	const [dragged, setDragged] = useState<{ from: number; to: number } | null>(null);
	const shown = dragged?.from === value ? dragged.to : value;
	const text = valueText(shown);
	return (
		<div className={classNames("an-slider", className)}>
			<input
				{...rest}
				{...control}
				ref={controlRef}
				type="range"
				value={shown}
				aria-valuetext={text}
				onInput={(event) => {
					const next = Number(targetValue(event));
					setDragged({ from: value, to: next });
					onInput?.(next);
				}}
				onChange={(event) => {
					setDragged(null);
					onChange?.(Number(targetValue(event)));
				}}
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
