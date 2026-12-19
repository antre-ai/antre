import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useUniqueId } from "./hooks";

/** What is wrong, by the name of the field, in the order of the form. */
export type FieldErrors = Record<string, string | null | undefined>;

export interface FormErrors {
	/** Goes on the field called `name`: `<TextField {...errors.field("name")} … />`. */
	field: (name: string) => { id: string; error: string | undefined };
	/** Why the server refused: for the `FormMessage` beside the buttons. */
	refusal: string | null;
	/** Shows what is wrong beside each field, puts the user in the first one, and says whether all is right. */
	accept: (wrong: FieldErrors | null) => boolean;
	refuse: (reason: string) => void;
	clear: () => void;
}

function showControl(id: string): void {
	const control = document.getElementById(id);
	// A closed disclosure keeps its fields out of reach of the focus.
	for (let folded = control?.closest("details"); folded; folded = folded.parentElement?.closest("details")) {
		folded.open = true;
	}
	control?.focus();
	// As with the Tab key: what is typed next replaces the refused value.
	if (control instanceof HTMLInputElement) control.select();
	(control?.closest(".an-field") ?? control)?.scrollIntoView({ block: "nearest" });
}

/**
 * What is wrong in a form. Typing in a field takes its error away; for a form that forgets them all at the first change,
 * call `clear`. The ids of the fields start with `idBase`.
 */
export function useFormErrors(idBase?: string): FormErrors {
	const generatedId = useUniqueId();
	const base = idBase ?? generatedId;
	const [errors, setErrors] = useState<FieldErrors>({});
	const [refusal, setRefusal] = useState<string | null>(null);
	const firstWrong = useRef<string | null>(null);
	const idOf = (name: string): string => `${base}-${name}`;

	useLayoutEffect(() => {
		if (firstWrong.current) showControl(idOf(firstWrong.current));
		firstWrong.current = null;
	}, [errors]);

	useLayoutEffect(() => {
		const wrong = Object.keys(errors).filter((name) => errors[name]);
		if (wrong.length === 0) return;
		const onInput = ({ target }: Event): void => {
			const edited = wrong.find((name) => target instanceof Element && target.id === idOf(name));
			if (edited) setErrors((current) => ({ ...current, [edited]: null }));
		};
		document.addEventListener("input", onInput);
		return () => document.removeEventListener("input", onInput);
	}, [errors]);

	function accept(wrong: FieldErrors | null): boolean {
		const found = wrong ?? {};
		firstWrong.current = Object.keys(found).find((name) => found[name]) ?? null;
		setErrors(found);
		setRefusal(null);
		return firstWrong.current === null;
	}

	return {
		field: (name) => ({ id: idOf(name), error: errors[name] || undefined }),
		refusal,
		accept,
		refuse: (reason) => {
			setErrors({});
			setRefusal(reason);
		},
		clear: () => {
			accept(null);
		},
	};
}
