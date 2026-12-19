import type { VNode } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import { Button, type ButtonProps } from "./Button";

export interface SaveState {
	saving: boolean;
	/** True for two seconds after a save. */
	saved: boolean;
	error: string | null;
	setSaving: (saving: boolean) => void;
	flashSaved: () => void;
	/** Said in a toast when the form has left the page meanwhile, after the `name` of `useSaveState`. */
	setError: (message: string | null) => void;
	reset: () => void;
}

const SAVED_MS = 2000;

/**
 * `name` is what the form saves, for the toast of a failure that comes once it has left the page: "Memory: not saved.
 * The disk is full". Give none when the messages already name it: "Could not save the memory settings: the disk is full".
 */
export function useSaveState(name?: string): SaveState {
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [error, setShownError] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const shown = useRef(true);
	useLayoutEffect(
		() => () => {
			shown.current = false;
		},
		[],
	);

	const flashSaved = useCallback(() => {
		setSaved(true);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setSaved(false), SAVED_MS);
	}, []);

	const setError = useCallback(
		(message: string | null) => {
			if (shown.current) setShownError(message);
			else if (message) showToast(name ? t("common:errors.notSaved", { name, reason: message }) : message, "error");
		},
		[name],
	);

	const reset = useCallback(() => {
		setSaving(false);
		setSaved(false);
		setShownError(null);
	}, []);

	return { saving, saved, error, setSaving, flashSaved, setError, reset };
}

export interface SaveButtonProps extends Omit<ButtonProps, "busy" | "children" | "label"> {
	saving: boolean;
	saved?: boolean;
	label?: string;
}

/** The main action of a form: "Save", then "Saving…", then "Saved". */
export function SaveButton({
	saving,
	saved = false,
	label = t("common:actions.save"),
	variant = "primary",
	...rest
}: SaveButtonProps): VNode {
	const outcome = saving ? t("common:actions.saving") : saved ? t("common:actions.saved") : null;
	return (
		<>
			<Button {...rest} variant={variant} busy={saving} icon={saved ? "check" : rest.icon}>
				{outcome ?? label}
			</Button>
			<span className="sr-only" aria-live="polite">
				{outcome}
			</span>
		</>
	);
}
