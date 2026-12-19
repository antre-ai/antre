import type { VNode } from "preact";

/** The `error` of a row whose action failed, read aloud when it comes. */
export function RowFailure({ lines }: { lines: ReadonlyArray<string> }): VNode {
	return (
		<div role="alert">
			{lines.map((line) => (
				<div key={line}>{line}</div>
			))}
		</div>
	);
}
