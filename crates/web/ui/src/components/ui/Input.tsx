import type { ComponentChildren, ComponentProps, JSX, TargetedCompositionEvent, VNode } from "preact";
import { useState } from "preact/hooks";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useRedraw } from "./hooks";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";

export type InputType =
	| "text"
	| "password"
	| "number"
	| "email"
	| "url"
	| "search"
	| "tel"
	| "date"
	| "time"
	| "datetime-local";

export interface InputProps
	extends Omit<
			ComponentProps<"input">,
			"type" | "size" | "onInput" | "class" | "className" | "prefix" | "icon" | "role" | keyof ControlProps
		>,
		ControlProps {
	type?: InputType;
	/** Goes with `value`. Without it the field keeps what is typed: give a `defaultValue`. */
	onInput?: (value: string, event: InputEvent) => void;
	/** Keys, URLs, paths, commands. */
	mono?: boolean;
	size?: "sm" | "md";
	icon?: IconName;
	/** Inside the box, after the text: a unit, a small button. */
	end?: ComponentChildren;
	/** Placement only. */
	className?: string;
}

export function Input(props: InputProps): VNode {
	const {
		type = "text",
		onInput,
		mono,
		size = "md",
		icon,
		end,
		className,
		id,
		required,
		invalid,
		"aria-describedby": describedBy,
		...rest
	} = props;
	const control = useFieldControl({ id, required, invalid, "aria-describedby": describedBy });
	const redraw = useRedraw();
	// A caller that filters what is typed may keep the same `value`: draw again, so the refused text goes away.
	// Not for numbers, where "1.0" on the way to "1.05" would come back as "1".
	const dropRefused = (): void => {
		if (onInput && typeof rest.value === "string" && type !== "number") redraw();
	};
	const handleInput = (event: InputEvent): void => {
		onInput?.(targetValue(event), event);
		if (!event.isComposing) dropRefused();
	};
	const look = classNames("an-input", mono && "an-input--mono", size === "sm" && "an-input--sm");
	// Preact types `<input>` as one member per `type` literal, which a run-time type cannot satisfy.
	const attributes = {
		...rest,
		...control,
		type,
		onInput: handleInput,
		onCompositionEnd: (event: TargetedCompositionEvent<HTMLInputElement>) => {
			rest.onCompositionEnd?.(event);
			dropRefused();
		},
	} as JSX.IntrinsicElements["input"];
	// `end={busy ? <Spinner /> : undefined}` keeps the box: a new `<input>` would lose the focus.
	const boxed = "icon" in props || "end" in props;
	if (!boxed) return <input {...attributes} className={classNames(look, className)} />;
	return (
		<div className={classNames(look, "an-input--box", className)}>
			{icon ? <Icon name={icon} /> : null}
			<input {...attributes} className="an-input__native" />
			{end}
		</div>
	);
}

export interface PasswordInputProps extends Omit<InputProps, "type"> {
	/** Turns off the button that shows the typed value. */
	revealable?: boolean;
}

/** A secret, with a button to check what was typed. */
export function PasswordInput({ revealable = true, end, ...props }: PasswordInputProps): VNode {
	const [revealed, setRevealed] = useState(false);
	return (
		<Input
			spellcheck={false}
			autocapitalize="off"
			autoComplete="off"
			{...props}
			type={revealed ? "text" : "password"}
			end={
				<>
					{end}
					{revealable ? (
						<IconButton
							icon={revealed ? "eye-off" : "eye"}
							label={revealed ? t("common:actions.hideValue") : t("common:actions.showValue")}
							disabled={props.disabled}
							onClick={() => setRevealed(!revealed)}
						/>
					) : null}
				</>
			}
		/>
	);
}

export interface SearchInputProps extends Omit<InputProps, "type" | "end" | "icon" | "onInput" | "value"> {
	value: string;
	onInput: (value: string) => void;
	/** Read by screen readers; a search box has no visible label. */
	label: string;
}

export function SearchInput({ value, onInput, label, ...props }: SearchInputProps): VNode {
	const clear = (event: MouseEvent): void => {
		const button = event.currentTarget as HTMLElement;
		button.parentElement?.querySelector("input")?.focus();
		onInput("");
	};
	return (
		<Input
			{...props}
			type="search"
			icon="search"
			aria-label={label}
			placeholder={props.placeholder ?? label}
			value={value}
			onInput={(next) => onInput(next)}
			end={value ? <IconButton icon="x" label={t("common:actions.clearSearch")} onClick={clear} /> : undefined}
		/>
	);
}

export interface TextFieldProps extends Omit<InputProps, keyof FieldTextProps>, FieldTextProps {}

export function TextField(props: TextFieldProps): VNode {
	const [field, { type, ...input }] = splitFieldProps(props);
	return (
		<Field {...field}>{type === "password" ? <PasswordInput {...input} /> : <Input type={type} {...input} />}</Field>
	);
}
