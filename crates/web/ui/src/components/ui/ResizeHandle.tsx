import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

const KEY_STEP = 24;

export interface ResizeHandleProps extends Omit<RootProps, "onResize"> {
	/** What it resizes: "Resize the sidebar". */
	label: string;
	/** The side of the panel it is on: it grows towards that side. */
	side: "left" | "right";
	/** Width of the panel, in px. */
	width: number;
	min: number;
	max?: number;
	onResize: (width: number) => void;
	/** Once, when a drag ends or after a key: the time to save the width. */
	onResized?: (width: number) => void;
	/** The width a double click goes back to. */
	defaultWidth?: number;
}

/**
 * The edge of a side panel, to drag or to move with the arrows. Draw it inside
 * the panel, which must be positioned. Not on phones, where a panel takes the
 * whole width.
 */
export function ResizeHandle({
	label,
	side,
	width,
	min,
	max = Number.POSITIVE_INFINITY,
	onResize,
	onResized,
	defaultWidth,
	...rest
}: ResizeHandleProps): VNode {
	const drag = useRef<{ from: number; width: number; now: number } | null>(null);
	const [dragged, setDragged] = useState(false);
	const growth = side === "right" ? 1 : -1;
	const clamp = (wanted: number): number => Math.round(Math.min(max, Math.max(min, wanted)));

	const resizeTo = (wanted: number): void => {
		const next = clamp(wanted);
		if (next !== width) onResize(next);
		onResized?.(next);
	};
	const stop = (): void => {
		const { current: last } = drag;
		drag.current = null;
		setDragged(false);
		if (last && last.now !== last.width) onResized?.(last.now);
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be dragged.
		<div
			{...rest}
			role="separator"
			aria-orientation="vertical"
			aria-label={label}
			aria-valuemin={min}
			aria-valuemax={Number.isFinite(max) ? max : undefined}
			aria-valuenow={width}
			tabIndex={0}
			className={classNames("an-resize", `an-resize--${side}`, dragged && "is-dragged")}
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				// No mouse event follows: the drag must not select the text it goes over.
				event.preventDefault();
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = { from: event.clientX, width, now: width };
				setDragged(true);
			}}
			onPointerMove={(event) => {
				const { current: started } = drag;
				if (!started) return;
				const next = clamp(started.width + growth * (event.clientX - started.from));
				if (next === started.now) return;
				started.now = next;
				onResize(next);
			}}
			onPointerUp={stop}
			onPointerCancel={stop}
			onDblClick={defaultWidth === undefined ? undefined : () => resizeTo(defaultWidth)}
			onKeyDown={(event) => {
				const step = event.key === "ArrowRight" ? growth : event.key === "ArrowLeft" ? -growth : 0;
				if (!step) return;
				event.preventDefault();
				resizeTo(width + step * KEY_STEP);
			}}
		/>
	);
}
