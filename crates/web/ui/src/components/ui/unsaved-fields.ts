// Whether the fields of a form still hold what they held before the user
// touched them. Values that arrive from the server before that are not changes.

import { useEffect, useRef } from "preact/hooks";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const FIELDS = 'input:not([type="search"]), select, textarea';

function contentOf(field: Field): string {
	const checked = field instanceof HTMLInputElement && field.checked;
	return `${checked}:${field.value}`;
}

export interface UnsavedFields {
	/** To call before each interaction: it can be the first one with a field that has just appeared. */
	remember: (form: HTMLElement) => void;
	hasChanges: () => boolean;
}

/** A new `step` starts afresh: the one before was sent. */
export function useUnsavedFields(step: unknown): UnsavedFields {
	const contents = useRef(new Map<Field, string>()).current;
	useEffect(() => () => contents.clear(), [step]);
	return {
		remember: (form) => {
			for (const field of form.querySelectorAll<Field>(FIELDS)) {
				if (!contents.has(field)) contents.set(field, contentOf(field));
			}
		},
		hasChanges: () => [...contents].some(([field, content]) => field.isConnected && contentOf(field) !== content),
	};
}
