import type { ComponentChildren, VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { classNames } from "./class-names";
import { FOCUSABLE, hasNextStop } from "./focus-stops";
import { useLayer } from "./layers";
import { type HangingPlace, hangPopover } from "./place";
import { isPhone } from "./viewport";

interface PopoverProps {
	/** The control it hangs from, which gets the focus back. */
	anchor: HTMLElement;
	/** Title of the sheet on phones, and name of a `dialog`. */
	label?: string;
	/** `dialog` for a box with controls of its own. Without it, what is inside says what it is, such as a listbox. */
	role?: "dialog";
	onClose: () => void;
	/** `close` gives the focus back before what follows, such as a dialog that opens. */
	children: (close: () => void) => ComponentChildren;
	/** At least as wide as its anchor. */
	matchWidth?: boolean;
	maxHeight?: number;
	/** The height it would have with all its content in view, when a part of it scrolls. */
	wantedHeight?: (box: HTMLElement) => number;
	className?: string;
}

function scrolledAround(element: HTMLElement): number {
	let total = 0;
	for (let box = element.parentElement; box; box = box.parentElement) total += box.scrollTop;
	return total;
}

/**
 * A box that hangs from a control: a sheet on phones. Closes on Escape, a Tab
 * past its last control, a click beside and a scroll that moves its anchor. For actions use a menu, for
 * options a `Combobox`.
 */
export function Popover({
	anchor,
	label,
	role,
	onClose,
	children,
	matchWidth,
	maxHeight = 360,
	wantedHeight = (box) => box.scrollHeight,
	className,
}: PopoverProps): VNode {
	const [sheet] = useState(isPhone);
	const [place, setPlace] = useState<HangingPlace | null>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const pressedOutside = useRef(false);

	const close = (): void => {
		const focused = document.activeElement;
		// A click on something else has already put the focus where the user wanted.
		if (focused === document.body || boxRef.current?.contains(focused)) anchor.focus({ preventScroll: true });
		onClose();
	};
	const latestClose = useRef(close);
	latestClose.current = close;

	useLayer(true, {
		onEscape: close,
		onTab: (event) => {
			if (boxRef.current && hasNextStop(boxRef.current, event.shiftKey)) return;
			event.preventDefault();
			close();
		},
	});

	const hang = (): void => {
		const box = boxRef.current;
		if (sheet || !box) return;
		const size = { width: box.offsetWidth, height: Math.min(maxHeight, wantedHeight(box)) };
		setPlace((current) => {
			const next = hangPopover(anchor.getBoundingClientRect(), size, current?.side);
			const same =
				current?.side === next.side &&
				current.left === next.left &&
				current.offset === next.offset &&
				current.maxHeight === next.maxHeight;
			return same ? current : next;
		});
	};
	useLayoutEffect(hang);

	useLayoutEffect(
		() => () => {
			// Closed by its owner, or because the control was blocked meanwhile.
			if (boxRef.current?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
		},
		[],
	);

	useEffect(() => {
		if (sheet) return;
		const openedAt = { top: anchor.getBoundingClientRect().top, scrolled: scrolledAround(anchor) };
		// A scroll that ends just after the click must not close it: only one that moves the anchor away.
		// A dialog that is still rising moves it too, without any scroll.
		const onScroll = (event: Event): void => {
			if (!(event.target as Node).contains(anchor)) return;
			if (scrolledAround(anchor) === openedAt.scrolled) return;
			if (Math.abs(anchor.getBoundingClientRect().top - openedAt.top) > 2) latestClose.current();
		};
		window.addEventListener("scroll", onScroll, true);
		// Not a reason to close: on a tablet, the keyboard of a field resizes the window.
		window.addEventListener("resize", hang);
		return () => {
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", hang);
		};
	}, []);

	const hanging = {
		minWidth: matchWidth ? `${anchor.offsetWidth}px` : undefined,
		maxHeight: `${Math.min(maxHeight, place?.maxHeight ?? maxHeight)}px`,
		left: `${place?.left ?? 0}px`,
		[place?.side === "above" ? "bottom" : "top"]: `${place?.offset ?? 0}px`,
		// Not `visibility`: what is in it takes the focus before it has its place.
		opacity: place ? undefined : 0,
	};
	return (
		<div
			className={classNames("an-menu-layer", sheet && "an-menu-layer--sheet")}
			onMouseDown={(event) => {
				pressedOutside.current = event.target === event.currentTarget;
				// Else the press gives the focus to the dialog behind.
				if (!(event.target as Element).closest(FOCUSABLE)?.closest(".an-menu-layer")) event.preventDefault();
			}}
			onClick={(event) => {
				// Selecting the text of a field may end outside, but did not start there.
				if (pressedOutside.current && event.target === event.currentTarget) close();
			}}
		>
			<div
				ref={boxRef}
				{...(role && { role, "aria-label": label, "aria-modal": sheet || undefined })}
				className={classNames(sheet ? "an-sheet" : "an-menu", className)}
				style={sheet ? undefined : hanging}
			>
				{sheet && label ? <div className="an-sheet__title">{label}</div> : null}
				{children(close)}
			</div>
		</div>
	);
}
