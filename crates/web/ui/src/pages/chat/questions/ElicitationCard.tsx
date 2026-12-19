// ── MCP elicitation form card ───────────────────────────────

import { useMemo, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { Checkbox, RadioGroup } from "../../../components/ui/Checkbox";
import { Fieldset } from "../../../components/ui/Field";
import { useUniqueId } from "../../../components/ui/hooks";
import { type InputType, TextField } from "../../../components/ui/Input";
import { FormMessage } from "../../../components/ui/Notice";
import { TextAreaField } from "../../../components/ui/Textarea";
import { useTranslation } from "../../../i18n";
import { answerQuestion, type PendingQuestion } from "../../../stores/question-store";
import type { ElicitationQuestion } from "../../../types/questions";
import {
	buildContent,
	type FormControl,
	type FormValue,
	type FormValues,
	formControls,
	initialJson,
	initialValues,
	parseJsonContent,
} from "./form-model";

interface FieldProps {
	control: FormControl;
	value: FormValue;
	disabled: boolean;
	onChange: (value: FormValue) => void;
}

function inputType(control: FormControl): InputType {
	if (control.kind === "number" || control.kind === "integer") return "number";
	switch (control.format) {
		case "email":
			return "email";
		case "uri":
			return "url";
		case "date":
			return "date";
		default:
			return "text";
	}
}

function FieldControl({ control, value, disabled, onChange }: FieldProps) {
	const { label, description: hint } = control;
	const hintId = useUniqueId();
	if (control.kind === "boolean") {
		return <Checkbox {...{ label, hint, disabled, onChange }} checked={value === true} />;
	}
	if (control.kind === "choice") {
		return (
			<div className="flex flex-col gap-1">
				<RadioGroup
					{...{ label, disabled, onChange }}
					inline
					value={typeof value === "string" ? value : ""}
					options={control.choices}
					aria-describedby={hint ? hintId : undefined}
				/>
				{hint ? (
					<p id={hintId} className="m-0 text-xs text-ink-muted">
						{hint}
					</p>
				) : null}
			</div>
		);
	}
	if (control.kind === "multi") {
		const picked = Array.isArray(value) ? value : [];
		return (
			<Fieldset legend={label} hint={hint}>
				{control.choices.map((choice) => (
					<Checkbox
						key={choice.value}
						label={choice.label}
						checked={picked.includes(choice.value)}
						disabled={disabled}
						onChange={(checked) =>
							onChange(checked ? [...picked, choice.value] : picked.filter((each) => each !== choice.value))
						}
					/>
				))}
			</Fieldset>
		);
	}
	return (
		<TextField
			{...{ label, hint, disabled }}
			type={inputType(control)}
			step={control.kind === "integer" ? 1 : "any"}
			value={typeof value === "string" ? value : ""}
			required={control.required}
			onInput={onChange}
		/>
	);
}

interface ElicitationCardProps {
	pending: PendingQuestion;
	question: ElicitationQuestion;
	expired: boolean;
	countdown: string;
}

export function ElicitationCard({ pending, question, expired, countdown }: ElicitationCardProps) {
	const { t } = useTranslation("chat");
	const controls = useMemo(() => formControls(question.schema), [question.schema]);
	const [values, setValues] = useState<FormValues>(() => (controls ? initialValues(question.schema, controls) : {}));
	const [json, setJson] = useState(() => initialJson(question.schema));
	const [localError, setLocalError] = useState<string | null>(null);
	const disabled = pending.submitting || expired;

	const submit = (e: Event) => {
		e.preventDefault();
		if (disabled) return;
		if (!controls) {
			const content = parseJsonContent(json);
			if (!content) {
				setLocalError(t("questions.jsonInvalid"));
				return;
			}
			setLocalError(null);
			void answerQuestion(question.id, { type: "form", content });
			return;
		}
		const built = buildContent(controls, values);
		if ("missing" in built) {
			setLocalError(t("questions.missingField", { field: built.missing }));
			return;
		}
		setLocalError(null);
		void answerQuestion(question.id, { type: "form", content: built.content });
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || disabled) return;
		e.preventDefault();
		e.stopPropagation();
		void answerQuestion(question.id, { type: "cancel" });
	};

	return (
		<form onSubmit={submit} onKeyDown={onKeyDown} noValidate={true}>
			<Card
				active
				title={t("questions.fromServer", { server: question.server })}
				data-question-id={question.id}
				aria-label={t("questions.region")}
				footer={
					<>
						<span className="approval-countdown">{countdown}</span>
						<Button
							disabled={disabled}
							title={t("questions.cancelKey")}
							onClick={() => void answerQuestion(question.id, { type: "cancel" })}
						>
							{t("questions.cancel")}
						</Button>
						<Button disabled={disabled} onClick={() => void answerQuestion(question.id, { type: "decline" })}>
							{t("questions.decline")}
						</Button>
						<Button type="submit" variant="primary" disabled={disabled}>
							{t("questions.send")}
						</Button>
					</>
				}
			>
				<div className="whitespace-pre-wrap">{question.message}</div>
				{controls ? (
					controls.map((control) => (
						<FieldControl
							key={control.name}
							control={control}
							value={values[control.name]}
							disabled={disabled}
							onChange={(value) => setValues({ ...values, [control.name]: value })}
						/>
					))
				) : (
					<TextAreaField
						label={t("questions.jsonLabel")}
						mono
						rows={4}
						value={json}
						disabled={disabled}
						onInput={setJson}
					/>
				)}
				{localError || pending.error ? <FormMessage error={localError || pending.error} /> : null}
			</Card>
		</form>
	);
}
