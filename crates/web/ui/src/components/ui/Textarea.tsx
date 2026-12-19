import type { ComponentProps, VNode } from "preact";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useControlRef } from "./hooks";

export interface TextareaProps
	extends Omit<ComponentProps<"textarea">, "onInput" | "class" | "className" | keyof ControlProps>,
		ControlProps {
	onInput?: (value: string, event: InputEvent) => void;
	/** Code, JSON, prompts with a fixed layout. */
	mono?: boolean;
	/** Placement only. */
	className?: string;
}

export function Textarea({
	onInput,
	mono,
	className,
	id,
	required,
	invalid,
	"aria-describedby": describedBy,
	focusOnMount,
	ref,
	rows = 3,
	...rest
}: TextareaProps): VNode {
	const [, controlRef] = useControlRef(ref, focusOnMount);
	const control = useFieldControl({ id, required, invalid, "aria-describedby": describedBy });
	return (
		<textarea
			{...rest}
			{...control}
			ref={controlRef}
			rows={rows}
			spellcheck={mono ? false : rest.spellcheck}
			onInput={onInput ? (event) => onInput(targetValue(event), event) : undefined}
			className={classNames("an-input", mono && "an-input--mono", className)}
		/>
	);
}

export interface TextAreaFieldProps extends Omit<TextareaProps, keyof FieldTextProps>, FieldTextProps {}

export function TextAreaField(props: TextAreaFieldProps): VNode {
	const [field, textarea] = splitFieldProps(props);
	return (
		<Field {...field}>
			<Textarea {...textarea} />
		</Field>
	);
}
