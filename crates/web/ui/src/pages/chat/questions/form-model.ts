// ── Elicitation form model ──────────────────────────────────
//
// Turns an MCP elicitation schema into form controls, and the filled
// controls back into the answer content. A schema with a field the form
// cannot render falls back to one JSON text field. The server checks the
// answer against the schema either way.

import type { ElicitationField, ElicitationSchema } from "../../../types/questions";

export interface Choice {
	value: string;
	label: string;
}

export type ControlKind = "text" | "number" | "integer" | "boolean" | "choice" | "multi";

export interface FormControl {
	name: string;
	label: string;
	description?: string;
	required: boolean;
	kind: ControlKind;
	choices: Choice[];
	/** `email`, `uri`, `date`, `date-time` for text fields. */
	format?: string;
}

export type FormValue = string | boolean | string[];
export type FormValues = Record<string, FormValue>;

function fieldChoices(field: ElicitationField): Choice[] {
	const fromEnum = (field.enum ?? []).map((value, index) => ({ value, label: field.enumNames?.[index] ?? value }));
	const fromOneOf = (field.oneOf ?? []).map((option) => ({ value: option.const, label: option.title ?? option.const }));
	return [...fromEnum, ...fromOneOf];
}

function itemChoices(field: ElicitationField): Choice[] {
	const items = field.items;
	if (!items) return [];
	return [
		...(items.enum ?? []).map((value) => ({ value, label: value })),
		...(items.anyOf ?? []).map((option) => ({ value: option.const, label: option.title ?? option.const })),
	];
}

function controlKind(field: ElicitationField, choices: Choice[]): ControlKind | null {
	switch (field.type) {
		case "string":
			return choices.length > 0 ? "choice" : "text";
		case "number":
			return "number";
		case "integer":
			return "integer";
		case "boolean":
			return "boolean";
		case "array":
			return choices.length > 0 ? "multi" : null;
		default:
			return null;
	}
}

/** Form controls for `schema`, or null when it needs the JSON fallback. */
export function formControls(schema: ElicitationSchema): FormControl[] | null {
	const required = new Set(schema.required ?? []);
	const controls: FormControl[] = [];
	for (const [name, field] of Object.entries(schema.properties ?? {})) {
		const choices = field.type === "array" ? itemChoices(field) : fieldChoices(field);
		const kind = controlKind(field, choices);
		if (!kind) return null;
		controls.push({
			name,
			label: field.title || name,
			description: field.description,
			required: required.has(name),
			kind,
			choices,
			format: field.format,
		});
	}
	return controls;
}

function defaultValue(control: FormControl, field: ElicitationField | undefined): FormValue {
	const fallback = field?.default;
	switch (control.kind) {
		case "boolean":
			return typeof fallback === "boolean" ? fallback : false;
		case "multi":
			return Array.isArray(fallback) ? fallback.filter((v): v is string => typeof v === "string") : [];
		default:
			return fallback === undefined || fallback === null ? "" : String(fallback);
	}
}

export function initialValues(schema: ElicitationSchema, controls: FormControl[]): FormValues {
	return Object.fromEntries(
		controls.map((control) => [control.name, defaultValue(control, schema.properties[control.name])]),
	);
}

/** The JSON fallback's starting text: the schema's defaults. */
export function initialJson(schema: ElicitationSchema): string {
	const defaults = Object.fromEntries(
		Object.entries(schema.properties ?? {})
			.filter(([, field]) => field.default !== undefined)
			.map(([name, field]) => [name, field.default]),
	);
	return JSON.stringify(defaults, null, 2);
}

type ControlAnswer = { value: unknown } | { skip: true } | { missing: true };

function controlAnswer(control: FormControl, value: FormValue | undefined): ControlAnswer {
	if (control.kind === "boolean") return { value: value === true };
	if (control.kind === "multi") {
		const list = Array.isArray(value) ? value : [];
		return list.length > 0 || control.required ? { value: list } : { skip: true };
	}
	const text = typeof value === "string" ? value.trim() : "";
	if (!text) return control.required ? { missing: true } : { skip: true };
	if (control.kind !== "number" && control.kind !== "integer") return { value: text };
	const number = Number(text);
	return { value: Number.isFinite(number) ? number : text };
}

/** Answer content from filled controls. Empty optional fields are left out; `missing` has the required ones. */
export function buildContent(
	controls: FormControl[],
	values: FormValues,
): { content: Record<string, unknown>; missing: FormControl[] } {
	const content: Record<string, unknown> = {};
	const missing: FormControl[] = [];
	for (const control of controls) {
		const answer = controlAnswer(control, values[control.name]);
		if ("missing" in answer) missing.push(control);
		else if ("value" in answer) content[control.name] = answer.value;
	}
	return { content, missing };
}

/** Parse the JSON fallback; null unless it is a JSON object. */
export function parseJsonContent(text: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
