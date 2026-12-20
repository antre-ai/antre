// One tooltip for the page, shown for whatever carries `data-tip`: on hover
// after a delay, at once on keyboard focus. A touch shows only why a blocked
// control does nothing. Until a page mounts `TooltipHost`, components fall back
// to the browser's own `title`.

import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Place, placePopover } from "./place";

const HOVER_DELAY_MS = 500;

let hosted = false;

interface TipAttributes {
	title?: string;
	"data-tip"?: string;
	"data-tip-cut"?: string;
	"aria-description"?: string;
}

/** Attributes that give a control a tooltip. `label` is its accessible name: a tip that says more is read after it. */
export function tipAttributes(tip: string | undefined, label?: string): TipAttributes {
	if (!tip) return {};
	if (!hosted) return { title: tip };
	return { "data-tip": tip, "aria-description": tip === label ? undefined : tip };
}

/** `tipAttributes` for an element that Preact does not draw. */
export function applyTip(element: HTMLElement, tip: string | undefined, label?: string): void {
	const { title, "data-tip": text, "aria-description": description } = tipAttributes(tip, label);
	for (const [name, value] of Object.entries({ title, "data-tip": text, "aria-description": description })) {
		if (value) element.setAttribute(name, value);
		else element.removeAttribute(name);
	}
}

/** The whole text of a control or of a line, shown only while its box cuts or hides it. Screen readers already have it whole. */
export function cutTipAttributes(text: string | undefined): TipAttributes {
	return hosted && text ? { "data-tip": text, "data-tip-cut": "" } : {};
}

const LABELS = ".an-btn__label, .an-chip__label, .an-tab__label, .an-select__value, [data-tip-label]";

function isCut(anchor: HTMLElement): boolean {
	const text = anchor.querySelector(LABELS) ?? anchor;
	return !text.checkVisibility() || text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight;
}

interface OpenTip {
	text: string;
	anchor: HTMLElement;
}

function isOnScreen(anchor: HTMLElement): boolean {
	const { top, bottom } = anchor.getBoundingClientRect();
	return bottom > 0 && top < window.innerHeight;
}

/** The button of a list row, which covers all of it: its title has the tip, and the button the pointer and the focus. */
const ROW_BUTTON = ".an-item__hit";

function tipTarget(event: Event): HTMLElement | null {
	if (!(event.target instanceof Element)) return null;
	const anchor =
		event.target.closest<HTMLElement>("[data-tip]") ??
		event.target.closest(ROW_BUTTON)?.querySelector<HTMLElement>("[data-tip]") ??
		null;
	return anchor?.hasAttribute("data-tip-cut") && !isCut(anchor) ? null : anchor;
}

function hasFocus(anchor: HTMLElement, state: ":focus" | ":focus-visible"): boolean {
	return (anchor.closest(ROW_BUTTON) ?? anchor).matches(state);
}

/** Mount once, before the components it serves. */
export function TooltipHost(): VNode | null {
	hosted = true;
	const [tip, setTip] = useState<OpenTip | null>(null);
	const [place, setPlace] = useState<Place | null>(null);
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let hovered: HTMLElement | null = null;
		let shown: HTMLElement | null = null;
		const hide = (): void => {
			clearTimeout(timer);
			shown = null;
			setTip(null);
		};
		const show = (anchor: HTMLElement): void => {
			shown = anchor;
			const text = anchor.dataset.tip;
			if (text && anchor.isConnected) setTip({ text, anchor });
		};
		// Only what moves the control: a chat that is being written scrolls all the time.
		const onScroll = (event: Event): void => {
			if (!(shown && (event.target as Node).contains(shown))) return;
			// The Tab key scrolls to a control out of sight, and a tap may come while the page still moves: the tip
			// follows its control.
			if (hasFocus(shown, ":focus") && isOnScreen(shown)) show(shown);
			else hide();
		};
		const onPointerOver = (event: PointerEvent): void => {
			const anchor = tipTarget(event);
			// Between a button and its icon the pointer has not left.
			if (anchor === hovered) return;
			hovered = anchor;
			hide();
			if (anchor && event.pointerType !== "touch") timer = setTimeout(() => show(anchor), HOVER_DELAY_MS);
		};
		const onFocusIn = (event: FocusEvent): void => {
			const anchor = tipTarget(event);
			hide();
			if (anchor && hasFocus(anchor, ":focus-visible")) show(anchor);
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") hide();
		};
		const onClick = (event: MouseEvent): void => {
			const anchor = tipTarget(event);
			if (anchor?.getAttribute("aria-disabled") === "true") show(anchor);
		};
		document.addEventListener("pointerover", onPointerOver);
		document.addEventListener("pointerdown", hide);
		document.addEventListener("click", onClick, true);
		document.addEventListener("focusin", onFocusIn);
		document.addEventListener("focusout", hide);
		document.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("scroll", onScroll, true);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("pointerover", onPointerOver);
			document.removeEventListener("pointerdown", hide);
			document.removeEventListener("click", onClick, true);
			document.removeEventListener("focusin", onFocusIn);
			document.removeEventListener("focusout", hide);
			document.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("scroll", onScroll, true);
		};
	}, []);

	useLayoutEffect(() => {
		setPlace(
			tip && ref.current
				? placePopover(tip.anchor.getBoundingClientRect(), ref.current.getBoundingClientRect(), {
						align: "center",
						gap: 6,
					})
				: null,
		);
	}, [tip]);

	if (!tip) return null;
	return (
		<div
			ref={ref}
			role="tooltip"
			className="an-tip"
			style={place ? { left: `${place.left}px`, top: `${place.top}px` } : { visibility: "hidden" }}
		>
			<span className="an-tip__text">{tip.text}</span>
		</div>
	);
}
