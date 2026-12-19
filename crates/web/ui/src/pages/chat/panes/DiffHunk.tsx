import type { ComponentChildren, VNode } from "preact";
import type { DiffLine } from "./changes/api";

interface DiffHunkProps {
	/** The `@@` line. */
	title: string;
	/** At the end of the `@@` line. */
	action?: ComponentChildren;
	lines: DiffLine[];
	/** Draws the number of a line, the old one of a deleted line, to make it a control. */
	lineNumber?: (line: DiffLine) => ComponentChildren;
	/** Rows of three columns under a line. */
	below?: (line: DiffLine) => ComponentChildren;
}

const SIGNS: Record<DiffLine["kind"], string> = { add: "+", del: "-", context: " " };

export function DiffHunk({ title, action, lines, lineNumber, below }: DiffHunkProps): VNode {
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
