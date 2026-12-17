import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

interface FinishedFoldProps {
	count: number;
	label: string;
	children: ComponentChildren;
}

/** Finished rows of a background tray, folded under one line. */
export function FinishedFold({ count, label, children }: FinishedFoldProps) {
	const [open, setOpen] = useState(false);
	if (count === 0) return null;
	return (
		<div className="shell-task-finished">
			<button type="button" className="shell-task-finished-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className={`an-i an-i--sm ${open ? "an-i-chevron-down" : "an-i-chevron-right"}`} aria-hidden="true" />
				{label}
			</button>
			{open ? children : null}
		</div>
	);
}
