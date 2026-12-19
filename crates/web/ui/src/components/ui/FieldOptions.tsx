import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useRedraw } from "./hooks";
import { useLayer } from "./layers";
import { OptionList, type OptionListProps } from "./OptionList";
import { type HangingPlace, hangPopover } from "./place";

const MAX_HEIGHT = 360;

export interface FieldOptionsProps<Value extends string = string>
	extends Pick<
		OptionListProps<Value>,
		"label" | "options" | "groups" | "onFold" | "onPick" | "status" | "preselect" | "listId"
	> {
	/** The field being typed in: it keeps the focus. */
	field: HTMLElement;
	/** What the list hangs from, and is as wide as: the whole composer. The field by default. */
	anchor?: HTMLElement;
	/** On Escape, a click somewhere else, or when the field loses the focus. Take the list away. */
	onClose: () => void;
	"data-testid"?: string;
}

/**
 * Options that follow what is typed in a field, without leaving it: commands,
 * files, names. Draw it while there is something to propose; the owner reads
 * the text, gives the options, and writes the one that is picked.
 */
export function FieldOptions<Value extends string = string>({
	field,
	anchor = field,
	onClose,
	onFold,
	"data-testid": testId,
	...list
}: FieldOptionsProps<Value>): VNode {
	const boxRef = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<HangingPlace & { width: number }>();
	const redraw = useRedraw();
	const latestClose = useRef(onClose);
	latestClose.current = onClose;

	// Tab picks, or leaves the field as usual: nothing to keep in here.
	useLayer(true, { onEscape: onClose, onTab: () => undefined });

	const hang = (): void => {
		const box = boxRef.current;
		if (!box) return;
		const edges = anchor.getBoundingClientRect();
		const options = box.querySelector(".an-combo__list");
		const wanted = box.offsetHeight + (options ? options.scrollHeight - options.clientHeight : 0);
		const size = { width: edges.width, height: Math.min(MAX_HEIGHT, wanted) };
		setPlace((current) => {
			const next = { ...hangPopover(edges, size, current?.side), width: edges.width };
			const same =
				current && Object.entries(next).every(([name, value]) => current[name as keyof typeof next] === value);
			return same ? current : next;
		});
	};
	const latestHang = useRef(hang);
	latestHang.current = hang;
	useLayoutEffect(hang);

	useEffect(() => {
		// The field grows, scrolls, and moves with what is above it, which no event tells.
		let frame = 0;
		const follow = (): void => {
			latestHang.current();
			frame = requestAnimationFrame(follow);
		};
		follow();
		return () => cancelAnimationFrame(frame);
	}, []);

	useEffect(() => {
		const onBlur = (): void => {
			// Another window came to the front: the field still has the focus of this one.
			if (document.activeElement !== field) latestClose.current();
		};
		field.addEventListener("blur", onBlur);
		return () => field.removeEventListener("blur", onBlur);
	}, [field]);

	return (
		<div
			ref={boxRef}
			data-testid={testId}
			className="an-menu an-combo__popup an-field-options"
			style={{
				left: `${place?.left ?? 0}px`,
				width: `${place?.width ?? anchor.offsetWidth}px`,
				maxHeight: `${Math.min(MAX_HEIGHT, place?.maxHeight ?? MAX_HEIGHT)}px`,
				[place?.side === "above" ? "bottom" : "top"]: `${place?.offset ?? 0}px`,
				visibility: place ? undefined : "hidden",
			}}
			// Its edges and its scroll bar must not take the focus either.
			onMouseDown={(event) => event.preventDefault()}
		>
			<OptionList
				{...list}
				field={field}
				onFold={(group, folded) => {
					onFold?.(group, folded);
					// The list has another height, and maybe no more room on this side.
					redraw();
				}}
			/>
		</div>
	);
}
