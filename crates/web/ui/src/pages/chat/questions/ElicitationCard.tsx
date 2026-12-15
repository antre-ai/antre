// ── MCP elicitation form card ───────────────────────────────

import { useMemo, useState } from "preact/hooks";
import { useTranslation } from "../../../i18n";
import { answerQuestion, type PendingQuestion } from "../../../stores/question-store";
import { targetChecked, targetValue } from "../../../typed-events";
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
	idPrefix: string;
	onChange: (value: FormValue) => void;
}

const INPUT_CLASS =
	"w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]";

function inputType(control: FormControl): "number" | "email" | "url" | "date" | "text" {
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

function FieldControl({ control, value, disabled, idPrefix, onChange }: FieldProps) {
	const id = `${idPrefix}-${control.name}`;
	if (control.kind === "boolean") {
		return (
			<label className="inline-flex items-center gap-2 text-sm cursor-pointer">
				<input
					type="checkbox"
					checked={value === true}
					disabled={disabled}
					onChange={(e) => onChange(targetChecked(e))}
				/>
				{control.label}
			</label>
		);
	}
	if (control.kind === "choice" || control.kind === "multi") {
		const selected = Array.isArray(value) ? value : [value];
		const toggle = (choice: string, checked: boolean): FormValue => {
			if (control.kind === "choice") return choice;
			const list = Array.isArray(value) ? value : [];
			return checked ? [...list, choice] : list.filter((v) => v !== choice);
		};
		return (
			<fieldset className="question-field flex flex-wrap items-center gap-x-3 gap-y-1 border-0 p-0 m-0 text-sm">
				<legend className="question-field-label mb-1">{control.label}</legend>
				{control.choices.map((choice) => (
					<label key={choice.value} className="inline-flex items-center gap-1 cursor-pointer">
						<input
							type={control.kind === "choice" ? "radio" : "checkbox"}
							name={id}
							value={choice.value}
							checked={selected.includes(choice.value)}
							disabled={disabled}
							onChange={(e) => onChange(toggle(choice.value, targetChecked(e)))}
						/>
						{choice.label}
					</label>
				))}
			</fieldset>
		);
	}
	return (
		<label className="question-field flex flex-col gap-1 text-sm" htmlFor={id}>
			<span className="question-field-label">{control.label}</span>
			<input
				id={id}
				// Preact types each `type` value as its own input variant, so a computed one needs a cast.
				type={inputType(control) as "text"}
				step={control.kind === "integer" ? 1 : "any"}
				className={INPUT_CLASS}
				value={typeof value === "string" ? value : ""}
				required={control.required}
				disabled={disabled}
				onInput={(e) => onChange(targetValue(e))}
			/>
		</label>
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
	const idPrefix = `question-${question.id}`;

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
		<form className="question-form flex flex-col gap-2" onSubmit={submit} onKeyDown={onKeyDown} noValidate={true}>
			<div className="approval-label">{t("questions.fromServer", { server: question.server })}</div>
			<div className="question-text whitespace-pre-wrap text-sm">{question.message}</div>
			{controls ? (
				controls.map((control) => (
					<div key={control.name} className="flex flex-col gap-0.5">
						<FieldControl
							control={control}
							value={values[control.name]}
							disabled={disabled}
							idPrefix={idPrefix}
							onChange={(value) => setValues({ ...values, [control.name]: value })}
						/>
						{control.description ? <div className="text-xs text-[var(--muted)]">{control.description}</div> : null}
					</div>
				))
			) : (
				<label className="flex flex-col gap-1 text-sm" htmlFor={`${idPrefix}-json`}>
					<span className="question-field-label">{t("questions.jsonLabel")}</span>
					<textarea
						id={`${idPrefix}-json`}
						className={`${INPUT_CLASS} font-mono`}
						rows={4}
						value={json}
						disabled={disabled}
						onInput={(e) => setJson(targetValue(e))}
					/>
				</label>
			)}
			<div className="approval-btns">
				<button type="submit" className="approval-btn approval-allow" disabled={disabled}>
					{t("questions.send")}
				</button>
				<button
					type="button"
					className="approval-btn question-secondary"
					disabled={disabled}
					onClick={() => void answerQuestion(question.id, { type: "decline" })}
				>
					{t("questions.decline")}
				</button>
				<button
					type="button"
					className="approval-btn question-secondary"
					disabled={disabled}
					title={t("questions.cancelKey")}
					onClick={() => void answerQuestion(question.id, { type: "cancel" })}
				>
					{t("questions.cancel")}
				</button>
			</div>
			<div className="approval-countdown">{countdown}</div>
			{localError || pending.error ? (
				<div className="approval-status text-state-error" role="alert">
					{localError || pending.error}
				</div>
			) : null}
		</form>
	);
}
