// Where a floating box goes: under its anchor, above it when there is no room
// below, and always inside the window.

export interface Place {
	left: number;
	top: number;
}

export interface Edges {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

interface Size {
	width: number;
	height: number;
}

export interface PlaceOptions {
	/** Which edges of the anchor and of the box line up. */
	align?: "start" | "center" | "end";
	gap?: number;
	viewport?: Size;
}

/** Kept free along the edges of the window. */
const MARGIN = 8;

function startFor(anchor: Edges, width: number, align: PlaceOptions["align"]): number {
	if (align === "end") return anchor.right - width;
	if (align === "center") return (anchor.left + anchor.right - width) / 2;
	return anchor.left;
}

export interface HangingPlace {
	side: "below" | "above";
	left: number;
	/** Distance to the top of the window when below, to its bottom when above. */
	offset: number;
	maxHeight: number;
}

/**
 * For a box whose height changes while it is open, such as a list that is being
 * searched. It hangs from its anchor, so that it can grow and shrink, and
 * changes side only when it no longer fits where it is.
 */
export function hangPopover(
	anchor: Edges,
	box: Size,
	current: HangingPlace["side"] = "below",
	{ gap = 4, viewport = { width: window.innerWidth, height: window.innerHeight } }: PlaceOptions = {},
): HangingPlace {
	const room = { below: viewport.height - anchor.bottom - gap - MARGIN, above: anchor.top - gap - MARGIN };
	const other = current === "below" ? "above" : "below";
	const side = box.height > room[current] && room[other] > room[current] ? other : current;
	return {
		side,
		left: Math.max(MARGIN, Math.min(anchor.left, viewport.width - box.width - MARGIN)),
		offset: side === "below" ? anchor.bottom + gap : viewport.height - anchor.top + gap,
		maxHeight: room[side],
	};
}

/** Under the anchor, else above it, else beside it: on top of it, a second click would land on the box. */
export function placePopover(
	anchor: Edges,
	box: Size,
	{ align = "start", gap = 4, viewport = { width: window.innerWidth, height: window.innerHeight } }: PlaceOptions = {},
): Place {
	const lined = startFor(anchor, box.width, align);
	const below = anchor.bottom + gap;
	const above = anchor.top - gap - box.height;
	const fitsBelow = below + box.height + MARGIN <= viewport.height;
	const top = fitsBelow || above < MARGIN ? below : above;
	const after = anchor.right + gap;
	const before = anchor.left - gap - box.width;
	const beside = after + box.width + MARGIN <= viewport.width ? after : before >= MARGIN ? before : lined;
	const left = fitsBelow || above >= MARGIN ? lined : beside;
	return {
		left: Math.max(MARGIN, Math.min(left, viewport.width - box.width - MARGIN)),
		top: Math.max(MARGIN, Math.min(top, viewport.height - box.height - MARGIN)),
	};
}
