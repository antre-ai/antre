// Menu of actions or of options. One host renders whichever menu is open: a
// popover at the pointer on desktop, a bottom sheet on phones or after a touch
// long-press. Menus open from a right-click, a long-press, or a "…" button.

import { signal } from "@preact/signals";
import {
	type ComponentChildren,
	type ComponentProps,
	Fragment,
	render,
	type TargetedKeyboardEvent,
	type VNode,
} from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { Button } from "./Button";
import type { BlockedProps } from "./blocked";
import type { ButtonSize, ButtonVariant } from "./button-class";
import { ChipButton, type ChipLook } from "./Chip";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { Kbd } from "./Kbd";
import { useLayer } from "./layers";
import { type Edges, type Place, type PlaceOptions, placePopover } from "./place";
import { tipAttributes } from "./Tooltip";
import { isPhone } from "./viewport";

export interface MenuItem {
	id: string;
	label: string;
	icon?: IconName;
	danger?: boolean;
	disabled?: boolean;
	/** Why it cannot be used for now, under its label: the arrows still stop on it, and a click does nothing. */
	disabledReason?: string;
	/** Tooltip explaining the action. */
	title?: string;
	/** Draw a divider above this item. */
	separatorBefore?: boolean;
	/** Starts a group: a small title above this item. The next divider or title ends it. */
	heading?: string;
	/** Set for a choice among options: the item shows as a radio. */
	checked?: boolean;
	/** A second, smaller line under the label. */
	description?: string;
	/** Key hint drawn at the end of the row, e.g. `⌘⌥1`. */
	shortcut?: string;
	/** Short status after the label, e.g. "Open". */
	badge?: string;
	/** Opens this address in a new tab instead of running `onSelect`. */
	href?: string;
	onSelect?: () => void;
}

export interface MenuSpec {
	label: string;
	items: MenuItem[];
	/** A fact about what the menu is for, under its items. */
	note?: string;
	/** Who or what the menu is about, at the top of a sheet in place of its label. */
	about?: { picture: ComponentChildren; name: string; detail?: string };
}

interface OpenMenu extends MenuSpec {
	/** The button it hangs from, or the point of the click. */
	anchor: Edges;
	place: Pick<PlaceOptions, "align" | "gap">;
	sheet: boolean;
	returnFocus: HTMLElement | null;
}

export const openMenuState = signal<OpenMenu | null>(null);

const NOTE_ID = "an-menu-note";
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 10;

export function openContextMenu(
	spec: MenuSpec,
	at: { x: number; y: number } | HTMLElement,
	options: { fromTouch?: boolean; returnFocus?: HTMLElement | null } = {},
): void {
	const visible = spec.items.filter(Boolean);
	if (visible.length === 0) return;
	const fromElement = at instanceof HTMLElement;
	// Under a "…" the menu ends where the button ends; under a button with a text it starts where the text starts.
	const align = fromElement && !at.textContent?.trim() ? "end" : "start";
	openMenuState.value = {
		...spec,
		items: visible,
		anchor: fromElement ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y },
		place: { align, gap: fromElement ? 4 : 0 },
		sheet: options.fromTouch === true || isPhone(),
		returnFocus: options.returnFocus ?? (document.activeElement as HTMLElement | null),
	};
}

function closeContextMenu(): void {
	const open = openMenuState.value;
	openMenuState.value = null;
	open?.returnFocus?.focus?.();
}

/** A row cannot take the focus itself: the one of its controls that had it gets it back. */
function focusedIn(row: HTMLElement): HTMLElement {
	const focused = document.activeElement;
	return focused instanceof HTMLElement && row.contains(focused) ? focused : row;
}

interface Press {
	touch: TouchEvent;
	row: HTMLElement;
	x: number;
	y: number;
	timer: ReturnType<typeof setTimeout>;
	opened: boolean;
}

/** The touch in progress. Not in the trigger, which is made again each time its row is drawn. */
let press: Press | null = null;

function cancelPress(): void {
	if (press) clearTimeout(press.timer);
}

/**
 * Props that open `getMenu()` on right-click and on a touch long-press.
 * Spread them on the element the menu belongs to.
 */
export function contextMenuTrigger(getMenu: () => MenuSpec | null): {
	onContextMenu: (e: MouseEvent) => void;
	onTouchStart: (e: TouchEvent) => void;
	onTouchMove: (e: TouchEvent) => void;
	onTouchEnd: (e: TouchEvent) => void;
	onTouchCancel: () => void;
	onClickCapture: (e: MouseEvent) => void;
} {
	return {
		onContextMenu: (e) => {
			const menu = getMenu();
			if (!menu) return;
			e.preventDefault();
			e.stopPropagation();
			const row = e.currentTarget as HTMLElement;
			openContextMenu(menu, { x: e.clientX, y: e.clientY }, { returnFocus: focusedIn(row) });
		},
		onTouchStart: (e) => {
			// Already for a row inside this one.
			if (press?.touch === e) return;
			cancelPress();
			press = null;
			const touch = e.touches[0];
			if (!touch || e.touches.length > 1 || !getMenu()) return;
			const row = e.currentTarget as HTMLElement;
			const started: Press = {
				touch: e,
				row,
				x: touch.clientX,
				y: touch.clientY,
				opened: false,
				timer: setTimeout(() => {
					const menu = row.isConnected ? getMenu() : null;
					if (!menu) return;
					started.opened = true;
					openContextMenu(menu, { x: started.x, y: started.y }, { fromTouch: true, returnFocus: focusedIn(row) });
				}, LONG_PRESS_MS),
			};
			press = started;
		},
		onTouchMove: (e) => {
			const touch = e.touches[0];
			if (!(press && touch)) return;
			if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > LONG_PRESS_SLOP_PX) cancelPress();
		},
		onTouchEnd: (e) => {
			cancelPress();
			// A long-press must not also activate the row (open the session).
			if (press?.opened) e.preventDefault();
		},
		onTouchCancel: cancelPress,
		onClickCapture: (e) => {
			if (!press?.opened || press.row !== e.currentTarget) return;
			press = null;
			e.preventDefault();
			e.stopPropagation();
		},
	};
}

interface MenuButtonProps
	extends Omit<
			ComponentProps<"button">,
			"class" | "className" | "children" | "type" | "size" | "icon" | "label" | "title" | "onClick" | "ref"
		>,
		BlockedProps {
	getMenu: () => MenuSpec | null;
	/** Names the button; also its text when it has no `children`. */
	label: string;
	/** Tooltip when it should say more than `label`. */
	title?: string;
	/** For a button with a text. The default draws the "…" icon alone. */
	children?: ComponentChildren;
	/** An icon of the set, or beside a text or in a chip a drawn one, such as a small `Avatar`. */
	icon?: IconName | VNode;
	variant?: ButtonVariant;
	size?: ButtonSize;
	/** Draws the trigger as a chip of a toolbar, with its `children`. */
	chip?: ChipLook;
	/** The chip shows its icon alone, where there is no room for its text. */
	iconOnly?: boolean;
	className?: string;
}

/** Opens a menu: the "…" of a row, or a button with a chevron when it has `children`. */
export function MenuButton({
	getMenu,
	label,
	children,
	icon,
	variant,
	size = "sm",
	chip,
	iconOnly,
	className,
	...rest
}: MenuButtonProps): VNode {
	const open = openMenuState.value;
	const ref = useRef<HTMLButtonElement>(null);
	const expanded = !!open && open.returnFocus === ref.current;
	const trigger = {
		...rest,
		ref,
		"aria-haspopup": "menu",
		"aria-expanded": expanded,
		onClick: (event: MouseEvent) => {
			event.preventDefault();
			event.stopPropagation();
			const menu = getMenu();
			if (menu && ref.current) openContextMenu(menu, ref.current, { returnFocus: ref.current });
		},
	} as const;
	if (chip) {
		return (
			<ChipButton {...trigger} {...{ icon, label, iconOnly, expanded, className }} look={chip} popup="menu">
				{children ?? label}
			</ChipButton>
		);
	}
	if (!children) {
		const name = typeof icon === "string" ? icon : "more";
		return <IconButton {...trigger} icon={name} label={label} size={size} className={className} />;
	}
	return (
		<Button {...trigger} {...{ icon, variant, size, className }} aria-label={label} iconEnd="chevron-down">
			{children}
		</Button>
	);
}

function enabledItems(menu: HTMLElement | null): HTMLElement[] {
	return menu ? [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')] : [];
}

function focusItem(menu: HTMLElement | null, index: number): void {
	const items = enabledItems(menu);
	if (items.length === 0) return;
	items[(index + items.length) % items.length].focus();
}

function currentIndex(menu: HTMLElement | null): number {
	return enabledItems(menu).indexOf(document.activeElement as HTMLElement);
}

/** Typing a letter goes to the next item that starts with it. */
function focusByLetter(menu: HTMLElement | null, letter: string): boolean {
	const items = enabledItems(menu);
	const from = currentIndex(menu) + 1;
	const next = [...items.slice(from), ...items.slice(0, from)].find((item) =>
		item.dataset.label?.toLowerCase().startsWith(letter.toLowerCase()),
	);
	next?.focus();
	return !!next;
}

function MenuRow({ item, iconColumn }: { item: MenuItem; iconColumn: boolean }) {
	const common = {
		role: item.checked === undefined ? "menuitem" : "menuitemradio",
		"aria-checked": item.checked,
		className: classNames("an-menu__item", item.danger && "an-menu__item--danger"),
		"data-menu-item": item.id,
		"data-label": item.label,
		...tipAttributes(item.title),
		// One highlighted row at a time: the pointer takes the focus with it.
		onPointerMove: (event: PointerEvent) => {
			const row = event.currentTarget as HTMLElement;
			if (event.pointerType !== "touch" && document.activeElement !== row) row.focus({ preventScroll: true });
		},
	} as const;
	const content = (
		<>
			{item.icon ? <Icon name={item.icon} size="sm" /> : iconColumn ? <span className="an-menu__no-icon" /> : null}
			<span className="an-menu__text">
				<span>{item.label}</span>
				{item.description ? <span className="an-menu__description">{item.description}</span> : null}
				{item.disabledReason ? <span className="an-menu__reason">{item.disabledReason}</span> : null}
			</span>
			{item.badge ? <span className="an-badge an-badge--lake an-badge--sm">{item.badge}</span> : null}
			{item.checked ? <Icon name="check" size="sm" className="an-menu__check" /> : null}
			{item.shortcut ? (
				<span className="an-menu__keys" aria-hidden="true">
					<Kbd>{item.shortcut}</Kbd>
				</span>
			) : null}
		</>
	);
	if (item.href && !(item.disabled || item.disabledReason)) {
		return (
			<a {...common} href={item.href} target="_blank" rel="noopener noreferrer" onClick={closeContextMenu}>
				{content}
			</a>
		);
	}
	return (
		<button
			{...common}
			type="button"
			disabled={item.disabled}
			aria-disabled={item.disabledReason ? true : undefined}
			onClick={() => {
				if (item.disabledReason) return;
				closeContextMenu();
				item.onSelect?.();
			}}
		>
			{content}
		</button>
	);
}

function isLetter(event: KeyboardEvent): boolean {
	return event.key.length === 1 && event.key !== " " && !(event.ctrlKey || event.metaKey || event.altKey);
}

/** The items, cut where a divider or a title starts something else. */
function partsOf(items: MenuItem[]): MenuItem[][] {
	const parts: MenuItem[][] = [];
	for (const item of items) {
		if (parts.length === 0 || item.separatorBefore || item.heading) parts.push([]);
		parts.at(-1)?.push(item);
	}
	return parts;
}

function ContextMenuHost() {
	const open = openMenuState.value;
	const menuRef = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState<Place | null>(null);

	useLayoutEffect(() => {
		setPosition(null);
		if (!open || open.sheet || !menuRef.current) return;
		setPosition(placePopover(open.anchor, menuRef.current.getBoundingClientRect(), open.place));
	}, [open]);

	useLayer(!!open, {
		onEscape: closeContextMenu,
		onTab: (event) => {
			event.preventDefault();
			closeContextMenu();
		},
	});

	// Focus once the menu is placed: a popover stays hidden until measured. In a layout effect: one
	// still pending when the menu closes would take the focus back from where it was returned.
	useLayoutEffect(() => {
		if (open && (open.sheet || position)) focusItem(menuRef.current, 0);
	}, [open, position]);

	useEffect(() => {
		if (!open) return;
		const close = () => closeContextMenu();
		window.addEventListener("resize", close);
		window.addEventListener("blur", close);
		return () => {
			window.removeEventListener("resize", close);
			window.removeEventListener("blur", close);
		};
	}, [open]);

	if (!open) return null;

	const iconColumn = open.items.some((item) => item.icon);
	const onKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
		const index = currentIndex(menuRef.current);
		if (e.key === "ArrowDown") focusItem(menuRef.current, index + 1);
		else if (e.key === "ArrowUp") focusItem(menuRef.current, index - 1);
		else if (e.key === "Home") focusItem(menuRef.current, 0);
		else if (e.key === "End") focusItem(menuRef.current, -1);
		else if (!(isLetter(e) && focusByLetter(menuRef.current, e.key))) return;
		e.preventDefault();
		e.stopPropagation();
	};

	const style = open.sheet
		? undefined
		: {
				left: `${position?.left ?? 0}px`,
				top: `${position?.top ?? 0}px`,
				visibility: position ? "visible" : "hidden",
			};

	return (
		<div
			className={classNames("an-menu-layer", open.sheet && "an-menu-layer--sheet")}
			onMouseDown={(e) => {
				if (e.target === e.currentTarget) closeContextMenu();
			}}
			onContextMenu={(e) => {
				e.preventDefault();
				closeContextMenu();
			}}
		>
			<div
				ref={menuRef}
				className={open.sheet ? "an-sheet" : "an-menu"}
				role="menu"
				aria-label={open.label}
				aria-describedby={open.note ? NOTE_ID : undefined}
				style={style}
				onKeyDown={onKeyDown}
			>
				{open.sheet ? <SheetTop open={open} /> : null}
				{partsOf(open.items).map((items) => {
					const [{ id, heading, separatorBefore }] = items;
					const rows = items.map((item) => <MenuRow key={item.id} item={item} iconColumn={iconColumn} />);
					return (
						<Fragment key={id}>
							{separatorBefore ? <hr className="an-menu__sep" /> : null}
							{heading ? (
								// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is not allowed in a menu.
								<div className="an-menu__part" role="group" aria-label={heading}>
									<div className="an-menu__group" aria-hidden="true">
										{heading}
									</div>
									{rows}
								</div>
							) : (
								rows
							)}
						</Fragment>
					);
				})}
				{open.note ? (
					<div id={NOTE_ID} className="an-menu__note">
						{open.note}
					</div>
				) : null}
				{open.sheet ? (
					<button type="button" className="an-menu__item an-sheet__cancel" onClick={closeContextMenu}>
						{t("common:actions.cancel")}
					</button>
				) : null}
			</div>
		</div>
	);
}

function SheetTop({ open }: { open: OpenMenu }): VNode {
	if (!open.about) return <div className="an-sheet__title">{open.label}</div>;
	const { picture, name, detail } = open.about;
	return (
		<div className="an-sheet__about">
			{picture}
			<span className="an-sheet__about-text">
				<span className="an-sheet__about-name">{name}</span>
				{detail ? <span className="an-sheet__about-detail">{detail}</span> : null}
			</span>
		</div>
	);
}

let hostMounted = false;

/** Mount the single menu host once per page. */
export function mountContextMenuHost(): void {
	if (hostMounted) return;
	hostMounted = true;
	const host = document.createElement("div");
	host.id = "contextMenuHost";
	document.body.appendChild(host);
	render(<ContextMenuHost />, host);
}
