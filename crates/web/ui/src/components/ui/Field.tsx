// Label, hint and error around one control, wired for screen readers.

import type { ComponentChildren, VNode } from "preact";
import { createContext } from "preact";
import { useContext, useMemo } from "preact/hooks";
import { classNames } from "./class-names";
import { useUniqueId } from "./hooks";
import type { RootProps } from "./root-props";

interface FieldControl {
	id: string;
	labelId: string;
	describedBy?: string;
	invalid: boolean;
	required: boolean;
}

const FieldContext = createContext<FieldControl | null>(null);

/** What a control inherits from the `Field` around it; its own props win. */
export interface ControlProps {
	id?: string;
	required?: boolean;
	/** Marks the value as wrong. Inside a `Field`, set the field's `error` instead. */
	invalid?: boolean;
	"aria-describedby"?: string;
	/** Takes the focus once it is drawn: for the field that a button just opened. */
	focusOnMount?: boolean;
}

interface ControlAttributes {
	id?: string;
	required?: boolean;
	"aria-invalid"?: "true";
	"aria-describedby"?: string;
}

export function useFieldControl(props: ControlProps): ControlAttributes {
	const field = useContext(FieldContext);
	const describedBy = classNames(props["aria-describedby"], field?.describedBy);
	return {
		id: props.id ?? field?.id,
		required: props.required ?? (field?.required || undefined),
		"aria-invalid": (props.invalid ?? field?.invalid) ? "true" : undefined,
		"aria-describedby": describedBy || undefined,
	};
}

interface GroupAttributes {
	id?: string;
	"aria-label"?: string;
	"aria-labelledby"?: string;
	"aria-describedby"?: string;
	"aria-invalid"?: "true";
}

/** For a control made of several elements, which a `<label>` cannot name. Its own `label` wins. */
export function useFieldGroup(label: string | undefined): GroupAttributes {
	const field = useContext(FieldContext);
	return {
		id: field?.id,
		"aria-label": label,
		"aria-labelledby": label ? undefined : field?.labelId,
		"aria-describedby": field?.describedBy,
		"aria-invalid": field?.invalid ? "true" : undefined,
	};
}

export interface FieldTextProps {
	/** Always visible: a placeholder is not a label. */
	label: ComponentChildren;
	/** One line under the control. */
	hint?: ComponentChildren;
	/** Replaces the hint. Says what is wrong and what to do. */
	error?: ComponentChildren;
	required?: boolean;
	/** Keeps the label for screen readers only, when the context already says it. */
	hideLabel?: boolean;
	/** At the end of the label line: a link to where the key is found, a counter. */
	labelEnd?: ComponentChildren;
	/** `row` puts a short control at the end of the line of its label: a settings row. */
	layout?: "stack" | "row";
	/** Id of the control; generated when omitted. */
	id?: string;
	/** Placement only. */
	className?: string;
}

interface FieldProps extends Omit<RootProps, "id">, FieldTextProps {
	/** One control of this library. */
	children: ComponentChildren;
}

export function Field({
	label,
	hint,
	error,
	required = false,
	hideLabel,
	labelEnd,
	layout = "stack",
	id,
	className,
	children,
	...rest
}: FieldProps): VNode {
	const generatedId = useUniqueId();
	const controlId = id ?? generatedId;
	const note = error || hint;
	const labelId = `${controlId}-label`;
	const noteId = `${controlId}-note`;
	const control = useMemo<FieldControl>(
		() => ({ id: controlId, labelId, describedBy: note ? noteId : undefined, invalid: !!error, required }),
		[controlId, !!note, !!error, required],
	);
	const labelNode = (
		<label
			id={labelId}
			htmlFor={controlId}
			className={hideLabel ? "sr-only" : classNames("an-label", required && "is-required")}
		>
			{label}
		</label>
	);
	// Always there: screen readers announce a change in a live region, not a region that arrives with its text.
	const noteNode = (
		<div id={noteId} className={classNames("an-hint", !!error && "is-error")} aria-live="polite">
			{note}
		</div>
	);
	const controlNode = <FieldContext.Provider value={control}>{children}</FieldContext.Provider>;
	if (layout === "row") {
		return (
			<div {...rest} className={classNames("an-field", "an-field--row", className)}>
				<div className="an-field__text">
					{labelNode}
					{noteNode}
				</div>
				<div className="an-field__control">{controlNode}</div>
			</div>
		);
	}
	return (
		<div {...rest} className={classNames("an-field", className)}>
			{labelEnd ? (
				<div className="an-field__head">
					{labelNode}
					{labelEnd}
				</div>
			) : (
				labelNode
			)}
			{controlNode}
			{noteNode}
		</div>
	);
}

interface FieldsetProps extends RootProps<"fieldset"> {
	legend: ComponentChildren;
	hint?: ComponentChildren;
	/** Space between the fields; `row` puts them side by side and stacks them on phones. */
	layout?: "stack" | "row";
	className?: string;
	children: ComponentChildren;
}

/** Several controls that answer one question. */
export function Fieldset({ legend, hint, layout = "stack", className, children, ...rest }: FieldsetProps): VNode {
	return (
		<fieldset {...rest} className={classNames("an-fieldset", className)}>
			<legend className="an-label">{legend}</legend>
			{hint ? <div className="an-hint">{hint}</div> : null}
			<div className={layout === "row" ? "an-fields-row" : "an-fields"}>{children}</div>
		</fieldset>
	);
}

/** Splits the props of a ready-made field between the `Field` and its control. */
export function splitFieldProps<Props extends FieldTextProps>(
	props: Props,
): [FieldTextProps, Omit<Props, keyof FieldTextProps>] {
	const { label, hint, error, required, hideLabel, labelEnd, layout, id, className, ...control } = props;
	return [{ label, hint, error, required, hideLabel, labelEnd, layout, id, className }, control];
}
