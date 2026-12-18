import type { RefObject, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Input } from "./Input";
import { useLayer } from "./layers";

interface InlineEditProps {
	value: string;
	/** What is being renamed, for screen readers. */
	label: string;
	/**
	 * Enter, or leaving the field. Not called for an empty or unchanged name. The field stays until its
	 * owner takes it away, which may wait for the server.
	 */
	onCommit: (value: string) => void;
	/** Closes the field: after Escape, and after a name that changes nothing. */
	onCancel: () => void;
	/** The name this field stands in for, or its row: gets the focus back after Enter or Escape. */
	returnFocus: RefObject<HTMLElement | null>;
	maxLength?: number;
	placeholder?: string;
	className?: string;
}

/** A row cannot take the focus itself: its first control does. */
function giveBackFocus(target: HTMLElement | null): void {
	target?.focus();
	if (target && document.activeElement !== target) {
		target.querySelector<HTMLElement>("a[href], button:not(:disabled)")?.focus();
	}
}

/** Renames a thing where its name is shown. Mount it in place of the name. */
export function InlineEdit({
	value,
	label,
	onCommit,
	onCancel,
	returnFocus,
	className,
	...rest
}: InlineEditProps): VNode {
	const ref = useRef<HTMLInputElement>(null);
	const closing = useRef(false);
	const committed = useRef<string | null>(null);

	useLayoutEffect(() => {
		const field = ref.current;
		field?.focus();
		field?.select();
		return () => {
			closing.current = true;
			if (document.activeElement !== field) return;
			// The name is drawn again after this, and a question that the new name raised may take the focus.
			setTimeout(() => {
				if (document.activeElement === document.body) giveBackFocus(returnFocus.current);
			});
		};
	}, []);

	const commit = (): void => {
		const name = ref.current?.value.trim() ?? "";
		if (!name || name === value) {
			onCancel();
			return;
		}
		committed.current = name;
		onCommit(name);
	};
	// Closing the field fires a blur too, and so does leaving it while its owner still saves the name.
	const onBlur = (): void => {
		if (!closing.current && ref.current?.value.trim() !== committed.current) commit();
	};

	// A layer, so that Escape cancels the name and not the dialog around it.
	useLayer(true, { onEscape: onCancel });

	return (
		<Input
			{...rest}
			ref={ref}
			size="sm"
			aria-label={label}
			defaultValue={value}
			className={className}
			onBlur={onBlur}
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onKeyDown={(event) => {
				// The page has one-letter shortcuts, and the row may be a link.
				event.stopPropagation();
				if (event.key !== "Enter" || event.isComposing) return;
				event.preventDefault();
				if (!event.repeat) commit();
			}}
		/>
	);
}
