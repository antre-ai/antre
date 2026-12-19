import type { ComponentChildren, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

interface KeepFocusProps {
	/** Placement only. */
	className?: string;
	children: ComponentChildren;
}

/**
 * Around a list whose rows can be removed, or a button that goes when it is
 * pressed, such as "Retry". When what had the focus goes, the keyboard moves to
 * the row that takes its place, else to this box, instead of going back to the
 * top of the page.
 */
export function KeepFocus({ className, children }: KeepFocusProps): VNode {
	const box = useRef<HTMLDivElement>(null);
	const rows = (): HTMLElement[] => [...(box.current?.querySelectorAll<HTMLElement>("li") ?? [])];
	// Read while drawing: once it is out of the page, nothing says where the focus was.
	const focused = box.current?.contains(document.activeElement) ? document.activeElement : null;
	const index = focused ? rows().findIndex((row) => row.contains(focused)) : -1;

	useLayoutEffect(() => {
		if (!focused || document.activeElement !== document.body) return;
		const left = rows();
		const next = index < 0 ? undefined : left[Math.min(index, left.length - 1)];
		(next?.querySelector<HTMLElement>("button:not(:disabled)") ?? box.current)?.focus();
	});

	return (
		<div ref={box} tabIndex={-1} className={className}>
			{children}
		</div>
	);
}
