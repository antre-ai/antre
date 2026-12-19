import type { Ref, VNode } from "preact";
import { useState } from "preact/hooks";
import { targetValue } from "../../typed-events";
import { Chip } from "./Chip";
import { classNames } from "./class-names";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useControlRef, useRedraw } from "./hooks";

export interface TagInputProps extends ControlProps {
	values: ReadonlyArray<string>;
	onChange: (values: string[]) => void;
	/** Cleans what was typed, e.g. takes the `@` off a name. An empty result adds nothing. */
	normalize?: (text: string) => string;
	placeholder?: string;
	disabled?: boolean;
	className?: string;
	"aria-label"?: string;
	"data-field"?: string;
	ref?: Ref<HTMLInputElement>;
}

const SEPARATOR = /[,\n]/;

/** A list of short values: Enter, a comma or leaving the field adds one, Backspace removes the last. */
export function TagInput({
	values,
	onChange,
	normalize = (text) => text,
	className,
	id,
	required,
	invalid,
	"aria-describedby": describedBy,
	focusOnMount,
	ref,
	...rest
}: TagInputProps): VNode {
	const control = useFieldControl({ id, required, invalid, "aria-describedby": describedBy });
	const [text, setText] = useState("");
	const [inputRef, controlRef] = useControlRef(ref, focusOnMount);

	const redraw = useRedraw();

	const add = (typed: string): void => {
		const parts = typed.split(SEPARATOR).map((part) => part.trim());
		const tags = new Set(parts.filter(Boolean).map(normalize));
		const added = [...tags].filter((tag) => tag && !values.includes(tag));
		if (added.length > 0) onChange([...values, ...added]);
	};
	const commit = (): void => {
		add(text);
		setText("");
	};
	// Read from the text and not from the keys, which on-screen keyboards do not name.
	const take = (typed: string): void => {
		const end = typed.lastIndexOf(",") + 1;
		if (end > 0) add(typed.slice(0, end));
		setText(typed.slice(end).trimStart());
		redraw();
	};
	const onPaste = (event: ClipboardEvent): void => {
		const pasted = event.clipboardData?.getData("text") ?? "";
		// The field itself would join the lines.
		if (!pasted.includes("\n")) return;
		event.preventDefault();
		add(text + pasted);
		setText("");
	};
	const onKeyDown = (event: KeyboardEvent): void => {
		if (event.isComposing) return;
		if (event.key === "Enter") {
			event.preventDefault();
			commit();
		} else if (event.key === "Backspace" && !text && values.length > 0) {
			onChange(values.slice(0, -1));
		}
	};

	return (
		<div
			className={classNames("an-input", "an-input--tags", className)}
			onMouseDown={(event) => {
				if (event.target !== event.currentTarget) return;
				event.preventDefault();
				inputRef.current?.focus();
			}}
		>
			{values.map((value) => (
				<Chip
					key={value}
					onRemove={
						rest.disabled
							? undefined
							: (event) => {
									onChange(values.filter((kept) => kept !== value));
									// From the keyboard only: on touch, the focus opens the on-screen keyboard.
									if (event.detail === 0) inputRef.current?.focus();
								}
					}
				>
					{value}
				</Chip>
			))}
			<input
				{...rest}
				{...control}
				required={undefined}
				aria-required={control.required}
				ref={controlRef}
				type="text"
				autoComplete="off"
				spellcheck={false}
				className="an-input__native"
				value={text}
				onInput={(event) => {
					if (event.isComposing) setText(targetValue(event));
					else take(targetValue(event));
				}}
				onCompositionEnd={(event) => take(targetValue(event))}
				onPaste={onPaste}
				onKeyDown={onKeyDown}
				onBlur={commit}
			/>
		</div>
	);
}

export interface TagFieldProps extends Omit<TagInputProps, keyof FieldTextProps>, FieldTextProps {}

export function TagField(props: TagFieldProps): VNode {
	const [field, input] = splitFieldProps(props);
	return (
		<Field {...field}>
			<TagInput {...input} />
		</Field>
	);
}
