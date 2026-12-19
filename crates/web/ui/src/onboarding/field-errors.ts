import { useState } from "preact/hooks";

/** What is wrong with each field of a form, by the `name` of the field. */
type FieldErrors = Record<string, string | null>;

interface FieldProps {
	name: string;
	error: string | null;
	onInput: (value: string) => void;
}

interface FieldErrorsApi {
	/** Goes on the field `name`: typing in it takes its error away. */
	field: (name: string, onInput: (value: string) => void) => FieldProps;
	/** Shows what is wrong beside its field, puts the user on the first one, and says whether all is right. */
	accept: (form: HTMLFormElement | null, wrong: FieldErrors) => boolean;
}

export function useFieldErrors(): FieldErrorsApi {
	const [errors, setErrors] = useState<FieldErrors>({});

	function field(name: string, onInput: (value: string) => void): FieldProps {
		return {
			name,
			error: errors[name] ?? null,
			onInput: (value) => {
				setErrors((previous) => ({ ...previous, [name]: null }));
				onInput(value);
			},
		};
	}

	function accept(form: HTMLFormElement | null, wrong: FieldErrors): boolean {
		setErrors(wrong);
		const first = Object.keys(wrong).find((name) => wrong[name]);
		if (!first) return true;
		const control = form?.querySelector<HTMLElement>(`[name="${first}"]`);
		// A closed disclosure keeps its fields out of reach of the focus.
		control?.closest("details")?.setAttribute("open", "");
		control?.focus();
		return false;
	}

	return { field, accept };
}
