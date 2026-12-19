import type { ComponentChildren, VNode } from "preact";
import { cameThrough } from "../../../components/ui/event-path";
import { isTouch } from "../../../components/ui/viewport";
import type { DiffLine } from "./changes/api";

interface DiffHunkProps {
	/** The `@@` line. */
	title: string;
	/** At the end of the `@@` line. */
	action?: ComponentChildren;
	lines: DiffLine[];
	/** Draws the number of a line, the old one of a deleted line, to make it a control. */
	lineNumber?: (line: DiffLine) => ComponentChildren;
	/** What `lineNumber` does: a finger may tap the whole line for it, the number alone is too small. */
	onTapLine?: (line: DiffLine) => void;
	/** Rows of three columns under a line. */
	below?: (line: DiffLine) => ComponentChildren;
}

const SIGNS: Record<DiffLine["kind"], string> = { add: "+", del: "-", context: " " };

export function DiffHunk({ title, action, lines, lineNumber, onTapLine, below }: DiffHunkProps): VNode {
	const tap = (event: MouseEvent, line: DiffLine) => {
		if (isTouch() && !cameThrough(event, "button") && getSelection()?.isCollapsed) onTapLine?.(line);
	};
	return (
		<table className="side-diff__hunk">
			<tbody>
				<tr>
					<td colSpan={3} className="side-diff__header">
						<div className="side-diff__hunk-bar">
							<span className="truncate">{title}</span>
							{action}
						</div>
					</td>
				</tr>
				{lines.flatMap((line) => [
					<tr
						key={`${line.oldLine ?? ""}-${line.newLine ?? ""}`}
						className={`side-diff__line side-diff__line--${line.kind}`}
						data-line={line.kind}
						onClick={onTapLine ? (event) => tap(event, line) : undefined}
					>
						<td className="side-diff__number">
							{lineNumber && line.kind === "del" ? lineNumber(line) : (line.oldLine ?? "")}
						</td>
						<td className="side-diff__number">
							{lineNumber && line.kind !== "del" ? lineNumber(line) : (line.newLine ?? "")}
						</td>
						<td className="side-diff__text">
							<span aria-hidden="true">{SIGNS[line.kind]}</span>
							{line.text}
						</td>
					</tr>,
					below?.(line),
				])}
			</tbody>
		</table>
	);
}
