// ── MCP elicitation form card ───────────────────────────────

import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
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
import type { ElicitationQuestion, QuestionReply } from "../../../types/questions";
import { keepFocusAfter } from "../keep-focus-after";
import { TimeLeft } from "../TimeLeft";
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
import { useStartedAnswer } from "./started";

interface FieldProps {
	control: FormControl;
	value: FormValue;
	error?: string;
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

function FieldControl({ control, value, error, disabled, onChange }: FieldProps) {
	const { label, description: hint } = control;
	const hintId = useUniqueId();
	if (control.kind === "boolean") {
		return <Checkbox {...{ label, hint, disabled, onChange }} checked={value === true} />;
	}
	if (control.kind === "choice") {
		const note = error ?? hint;
		return (
			<div className="flex flex-col gap-1">
				<RadioGroup
					{...{ label, disabled, onChange }}
					inline
					value={typeof value === "string" ? value : ""}
					options={control.choices}
					aria-invalid={error ? true : undefined}
					aria-describedby={note ? hintId : undefined}
				/>
				{note ? (
					<p id={hintId} className={`m-0 text-xs ${error ? "text-state-error" : "text-ink-muted"}`}>
						{note}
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
			{...{ label, hint, error, disabled }}
			type={inputType(control)}
			step={control.kind === "integer" ? 1 : "any"}
			value={typeof value === "string" ? value : ""}
			required={control.required}
			onInput={onChange}
		/>
	);
}

const JSON_ANSWER = "";
const FIRST_WRONG = ':is(input, textarea)[aria-invalid="true"], fieldset[aria-invalid="true"] input';

interface ElicitationCardProps {
	pending: PendingQuestion;
	question: ElicitationQuestion;
	expired: boolean;
	now: number;
}

export function ElicitationCard({ pending, question, expired, now }: ElicitationCardProps) {
	const { t } = useTranslation("chat");
	const controls = useMemo(() => formControls(question.schema), [question.schema]);
	const [firstValues] = useState<FormValues>(() => (controls ? initialValues(question.schema, controls) : {}));
	const [values, setValues] = useState(firstValues);
	const [firstJson] = useState(() => initialJson(question.schema));
	const [json, setJson] = useState(firstJson);
	/** By name of control, or under `JSON_ANSWER`. */
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [refusals, setRefusals] = useState(0);
	const form = useRef<HTMLFormElement>(null);
	const disabled = pending.submitting || expired;
	const isStarted = json !== firstJson || JSON.stringify(values) !== JSON.stringify(firstValues);
	useStartedAnswer(question.id, isStarted);
	const answer = (reply: QuestionReply): void => void keepFocusAfter(() => answerQuestion(question.id, reply));

	const refuse = (found: Record<string, string>): void => {
		setErrors(found);
		setRefusals((count) => count + 1);
	};
	useLayoutEffect(() => {
		if (refusals > 0) form.current?.querySelector<HTMLElement>(FIRST_WRONG)?.focus();
	}, [refusals]);

	const submit = (e: Event) => {
		e.preventDefault();
		if (disabled) return;
		if (!controls) {
			const content = parseJsonContent(json);
			if (!content) {
				refuse({ [JSON_ANSWER]: t("questions.jsonInvalid") });
				return;
			}
			setErrors({});
			answer({ type: "form", content });
			return;
		}
		const { content, missing } = buildContent(controls, values);
		if (missing.length > 0) {
			refuse(
				Object.fromEntries(missing.map(({ name, label }) => [name, t("questions.missingField", { field: label })])),
			);
			return;
		}
		setErrors({});
		answer({ type: "form", content });
	};
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || disabled) return;
		e.preventDefault();
		e.stopPropagation();
		if (!isStarted) answer({ type: "cancel" });
	};

	return (
		<form ref={form} onSubmit={submit} onKeyDown={onKeyDown} noValidate={true}>
			<Card
				active
				title={t("questions.fromServer", { server: question.server })}
				data-question-id={question.id}
				aria-label={t("questions.region")}
				footer={
					<>
						<TimeLeft expiresAtMs={question.expiresAtMs} now={now} />
						<Button disabled={disabled} title={t("questions.cancelKey")} onClick={() => answer({ type: "cancel" })}>
							{t("questions.cancel")}
						</Button>
						<Button disabled={disabled} onClick={() => answer({ type: "decline" })}>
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
							error={errors[control.name]}
							disabled={disabled}
							onChange={(value) => {
								setValues({ ...values, [control.name]: value });
								setErrors(({ [control.name]: _fixed, ...others }) => others);
							}}
						/>
					))
				) : (
					<TextAreaField
						label={t("questions.jsonLabel")}
						mono
						rows={4}
						value={json}
						error={errors[JSON_ANSWER]}
						disabled={disabled}
						onInput={(text) => {
							setJson(text);
							setErrors({});
						}}
					/>
				)}
				{pending.error ? <FormMessage error={pending.error} /> : null}
			</Card>
		</form>
	);
}
