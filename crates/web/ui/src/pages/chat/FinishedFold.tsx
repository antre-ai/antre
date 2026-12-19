import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";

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
		<div className="finished-fold">
			<Button
				variant="ghost"
				size="sm"
				icon={open ? "chevron-down" : "chevron-right"}
				className="self-start"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{label}
			</Button>
			{open ? children : null}
		</div>
	);
}
