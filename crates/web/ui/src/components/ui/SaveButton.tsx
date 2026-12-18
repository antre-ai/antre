import type { VNode } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { Button, type ButtonProps } from "./Button";

export interface SaveState {
	saving: boolean;
	/** True for two seconds after a save. */
	saved: boolean;
	error: string | null;
	setSaving: (saving: boolean) => void;
	flashSaved: () => void;
	setError: (message: string | null) => void;
	reset: () => void;
}

export function useSaveState(flashDurationMs = 2000): SaveState {
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);

	const flashSaved = useCallback(() => {
		setSaved(true);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setSaved(false), flashDurationMs);
	}, [flashDurationMs]);

	const reset = useCallback(() => {
		setSaving(false);
		setSaved(false);
		setError(null);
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
