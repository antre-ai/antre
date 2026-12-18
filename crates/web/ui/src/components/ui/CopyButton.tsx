import type { ComponentProps, VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { writeClipboard } from "../../clipboard";
import { t } from "../../i18n";
import { Button } from "./Button";
import type { ButtonSize, ButtonVariant } from "./button-class";
import { IconButton } from "./IconButton";
import { Input, type InputProps } from "./Input";

const FEEDBACK_MS = 2000;

type CopyState = "idle" | "copied" | "failed";

export interface CopyButtonProps
	extends Omit<
		ComponentProps<"button">,
		"class" | "className" | "children" | "type" | "size" | "icon" | "label" | "title" | "onClick" | "ref"
	> {
	/** What to copy; a function when it is costly to build. */
	text: string | (() => string);
	/** Names the button, and is its text unless `iconOnly`. */
	label?: string;
	iconOnly?: boolean;
	variant?: ButtonVariant;
	size?: ButtonSize;
	/** Called with false when the browser refuses; the button says so by itself. */
	onCopied?: (ok: boolean) => void;
	/** Placement only. */
	className?: string;
}

/** Copies, then says for two seconds whether it worked. */
export function CopyButton({
	text,
	label = t("common:actions.copy"),
	iconOnly,
	variant,
	size = "sm",
	onCopied,
	className,
	...rest
}: CopyButtonProps): VNode {
	const [state, setState] = useState<CopyState>("idle");
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);

	const copy = async (): Promise<void> => {
		const ok = await writeClipboard(typeof text === "function" ? text() : text);
		onCopied?.(ok);
		setState(ok ? "copied" : "failed");
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setState("idle"), FEEDBACK_MS);
	};

	const texts: Record<CopyState, string> = {
		idle: label,
		copied: t("common:actions.copied"),
		failed: t("common:errors.copyFailed"),
	};
	const icon = state === "copied" ? "check" : state === "failed" ? "warn" : "copy";
	const shared = { ...rest, icon, size, className, onClick: () => void copy() } as const;
	return (
		<>
			{iconOnly ? (
				<IconButton {...shared} label={texts[state]} />
			) : (
				<Button {...shared} variant={variant}>
					{texts[state]}
				</Button>
			)}
			<span className="sr-only" aria-live="polite">
				{state === "idle" ? "" : texts[state]}
			</span>
		</>
	);
}

export interface CopyFieldProps extends Omit<InputProps, "value" | "onInput" | "type" | "end" | "icon" | "readOnly"> {
	value: string;
	/** What is copied, for screen readers; put a `Field` around it for a visible label. */
	label: string;
}

/** A value made to be copied: a URL, a command, a new key. A click selects it all. */
export function CopyField({ value, label, ...rest }: CopyFieldProps): VNode {
	return (
		<Input
			mono
			aria-label={label}
			{...rest}
			readOnly
			value={value}
			onFocus={(event) => event.currentTarget.select()}
			end={<CopyButton iconOnly text={value} label={`${t("common:actions.copy")} ${label}`} />}
		/>
	);
}
