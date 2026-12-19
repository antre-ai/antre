// Why a channel form was refused: on the field at fault, or on the line of the buttons for an answer of the server.

import { type Signal, useSignal } from "@preact/signals";
import { createContext } from "preact";
import { useContext, useMemo } from "preact/hooks";

import { t } from "../../i18n";
import type { RpcError } from "../../types";

/** What the server said went wrong: the text of its error code alone is "An internal server error occurred." */
export function failureReason(error: RpcError | undefined, fallback = t("errors:generic.title")): string {
	return error?.serverMessage || error?.message || fallback;
}

export interface FieldProblem {
	/** The `data-field` of the field at fault. */
	field: string;
	message: string;
}

export interface FormErrors {
	/** Shown by the field itself until it is edited. */
	problem: Signal<FieldProblem | null>;
	/** Why the server refused. */
	refusal: Signal<string>;
	blame: (field: string, message: string) => void;
	refuse: (message: string) => void;
	clear: () => void;
}

export function useFormErrors(): FormErrors {
	const problem = useSignal<FieldProblem | null>(null);
	const refusal = useSignal("");
	return useMemo(() => {
		const set = (nextProblem: FieldProblem | null, nextRefusal: string): void => {
			problem.value = nextProblem;
			refusal.value = nextRefusal;
		};
		return {
			problem,
			refusal,
			blame: (field, message) => set({ field, message }, ""),
			refuse: (message) => set(null, message),
			clear: () => set(null, ""),
		};
	}, [problem, refusal]);
}

export const FormErrorsContext = createContext<FormErrors | null>(null);

interface FieldError {
	error?: string;
	/** To call when the field is edited. */
	clearError: () => void;
}

export function useFieldError(field: string | undefined): FieldError {
	const problem = useContext(FormErrorsContext)?.problem;
	const found = problem?.value;
	const error = field && found?.field === field ? found.message : undefined;
	return {
		error,
		clearError: () => {
			if (error && problem) problem.value = null;
		},
	};
}
