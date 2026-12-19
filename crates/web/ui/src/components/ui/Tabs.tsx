import type { ComponentChildren, ComponentProps, RefObject, TargetedDragEvent, VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { StatusDot, type Tone } from "./Badge";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import type { RootProps } from "./root-props";
import { type Activation, rovingGroup } from "./roving";
import { cutTipAttributes } from "./Tooltip";

export interface Tab<Id extends string = string> {
	id: Id;
	label: string;
	/** Not part of the name of the tab. */
	count?: string | number;
	/** Something new or running inside. `label` says what, after the name of the tab. */
	dot?: { label: string; tone?: Tone; live?: boolean };
	icon?: IconName;
	/** For a title of any length beside short names: its end is cut before the row starts to scroll. */
	shrinks?: boolean;
	disabled?: boolean;
	/** Adds a cross beside the tab. The Delete key and the middle button of the mouse do the same. */
	onClose?: () => void;
	/** Names the cross; "Close" and the label by default. */
	closeLabel?: string;
}

export interface TabBarProps<Id extends string = string> extends RootProps {
	/** Names the group for screen readers. */
	label: string;
	tabs: ReadonlyArray<Tab<Id>>;
	/** Null when no tab is shown yet. */
	active: Id | null;
	onChange: (id: Id) => void;
	/** Prefix of the tab and panel ids; pass the same one to `TabPanel`. */
	idBase?: string;
	/** `manual` when showing a panel is slow: the arrows then only move. */
	activation?: Activation;
	/** `sm` inside a pane. */
	size?: "sm" | "md";
	/** Lets the user move the tabs, by dragging or with Alt+Shift+Arrow. `index` is the new place of the tab. */
	onReorder?: (id: Id, index: number) => void;
	/** A test id or a context menu on one tab and its cross. */
	tabAttributes?: (id: Id) => ComponentProps<"div">;
	/** Placement only. */
	className?: string;
}

/** Place among the tabs, 0 to their number, where something dropped at `x` lands. */
function dropPlace(bar: HTMLElement, x: number): number {
	const boxes = [...bar.querySelectorAll<HTMLElement>(".an-tab-box")].map((tab) => tab.getBoundingClientRect());
	const place = boxes.findIndex(({ left, width }) => x < left + width / 2);
	return place < 0 ? boxes.length : place;
}

/** Width of the fade in ui.css: a tab brought into view stays clear of it. */
const FADE_PX = 24;

interface CutSides {
	start: boolean;
	end: boolean;
}

/** The room beside the text of a tab, in px: while only this is out of sight, nothing is hidden. */
const TAB_ROOM = 12;

/** The sides where tabs are out of sight. */
function useCutSides(ref: RefObject<HTMLElement | null>, order: string): CutSides & { measure: () => void } {
	const [cut, setCut] = useState<CutSides>({ start: false, end: false });
	const measure = (): void => {
		const { current: bar } = ref;
		if (!bar) return;
		const start = bar.scrollLeft > TAB_ROOM;
		const end = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - TAB_ROOM;
		setCut((last) => (last.start === start && last.end === end ? last : { start, end }));
	};
	useLayoutEffect(() => {
		const { current: bar } = ref;
		if (!bar) return;
		const observer = new ResizeObserver(measure);
		for (const element of [bar, ...bar.children]) observer.observe(element);
		return () => observer.disconnect();
	}, [order]);
	return { ...cut, measure };
}

/** Sibling views of one thing. The row scrolls sideways when the tabs do not fit, and fades where some are hidden. */
export function TabBar<Id extends string = string>({
	label,
	tabs,
	active,
	onChange,
	idBase,
	activation,
	size,
	onReorder,
	tabAttributes,
	className,
	...rest
}: TabBarProps<Id>): VNode {
	const ref = useRef<HTMLDivElement>(null);
	const items = tabs.map((tab) => ({ value: tab.id, disabled: tab.disabled }));
	const group = rovingGroup({ items, current: active, onReach: onChange, activation });
	const [drag, setDrag] = useState<{ id: Id; place: number | null } | null>(null);

	useEffect(() => {
		const bar = ref.current;
		const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!(bar && tab)) return;
		// scrollIntoView would also scroll the page.
		const { left, right } = (tab.closest(".an-tab-box") ?? tab).getBoundingClientRect();
		const box = bar.getBoundingClientRect();
		if (left < box.left + FADE_PX) bar.scrollLeft -= box.left + FADE_PX - left;
		else if (right > box.right - FADE_PX) bar.scrollLeft += right - box.right + FADE_PX;
	}, [active]);

	// A tab loses the focus when it closes or moves: give it to the tab shown instead, or back to the one that moved.
	const touched = useRef<{ id: Id; closing: boolean } | null>(null);
	const order = tabs.map((tab) => tab.id).join("\n");
	const cut = useCutSides(ref, order);
	useLayoutEffect(() => {
		const { current: last } = touched;
		touched.current = null;
		// The user may be somewhere else by now: closing a tab can raise a question first.
		if (!last || document.activeElement !== document.body) return;
		const stops = [...(ref.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
		const same = stops.find((tab) => tab.dataset.value === last.id);
		if (last.closing && same) return;
		(same ?? stops.find((tab) => tab.tabIndex === 0))?.focus();
	}, [order]);

	const close = (tab: Tab<Id>): void => {
		touched.current = { id: tab.id, closing: true };
		tab.onClose?.();
	};

	const move = (id: Id, index: number): void => {
		const from = tabs.findIndex((tab) => tab.id === id);
		if (index < 0 || index >= tabs.length || index === from) return;
		touched.current = { id, closing: false };
		onReorder?.(id, index);
	};

	const onTabKey = (event: KeyboardEvent, tab: Tab<Id>, index: number): void => {
		const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
		if (onReorder && step && event.altKey && event.shiftKey) move(tab.id, index + step);
		else if (tab.onClose && event.key === "Delete") close(tab);
		else return;
		event.preventDefault();
	};

	const onDragOver = (event: TargetedDragEvent<HTMLDivElement>): void => {
		rest.onDragOver?.(event);
		if (!drag) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
		const place = dropPlace(event.currentTarget, event.clientX);
		if (place !== drag.place) setDrag({ ...drag, place });
	};
	const onDrop = (event: TargetedDragEvent<HTMLDivElement>): void => {
		rest.onDrop?.(event);
		if (!drag) return;
		event.preventDefault();
		const place = dropPlace(event.currentTarget, event.clientX);
		const from = tabs.findIndex((tab) => tab.id === drag.id);
		setDrag(null);
		move(drag.id, place > from ? place - 1 : place);
	};
	const onDragLeave = (event: TargetedDragEvent<HTMLDivElement>): void => {
		rest.onDragLeave?.(event);
		const inside = event.currentTarget.contains(event.relatedTarget as Node | null);
		if (drag && !inside) setDrag({ ...drag, place: null });
	};

	const keys = (tab: Tab<Id>): string | undefined =>
		classNames(tab.onClose && "Delete", onReorder && "Alt+Shift+ArrowLeft Alt+Shift+ArrowRight") || undefined;

	const draw = (tab: Tab<Id>, index: number): VNode => {
		const selected = tab.id === active;
		const button = (
			<button
				key={tab.id}
				type="button"
				role="tab"
				id={idBase ? `${idBase}-tab-${tab.id}` : undefined}
				aria-controls={idBase && selected ? `${idBase}-panel-${tab.id}` : undefined}
				aria-selected={selected}
				aria-keyshortcuts={keys(tab)}
				tabIndex={group.tabIndex(tab.id)}
				disabled={tab.disabled}
				data-value={tab.id}
				{...cutTipAttributes(tab.label)}
				className={classNames("an-tab", selected && "is-active", tab.shrinks && "is-shrinking")}
				onClick={() => onChange(tab.id)}
				onKeyDown={(event) => onTabKey(event, tab, index)}
				onAuxClick={(event) => {
					if (event.button === 1 && tab.onClose) close(tab);
				}}
			>
				{tab.icon ? <Icon name={tab.icon} size="sm" /> : null}
				<span className="an-tab__label">{tab.label}</span>
				{tab.count === undefined ? null : (
					<span className="an-count" aria-hidden="true">
						{tab.count}
					</span>
				)}
				{tab.dot ? <StatusDot {...tab.dot} /> : null}
			</button>
		);
		if (!(tab.onClose || onReorder || tabAttributes)) return button;
		return (
			<div
				key={tab.id}
				{...tabAttributes?.(tab.id)}
				className={classNames(
					"an-tab-box",
					tab.shrinks && "is-shrinking",
					drag?.id === tab.id && "is-dragged",
					drag?.place === index && "is-drop",
					drag?.place === tabs.length && index === tabs.length - 1 && "is-drop-after",
				)}
				draggable={!!onReorder}
				onDragStart={
					onReorder
						? (event) => {
								if (event.dataTransfer) {
									event.dataTransfer.effectAllowed = "move";
									event.dataTransfer.setData("text/plain", tab.label);
								}
								setDrag({ id: tab.id, place: null });
							}
						: undefined
				}
				onDragEnd={() => setDrag(null)}
			>
				{button}
				{tab.onClose ? (
					<button
						type="button"
						className="an-tab__close"
						// The Delete key does it: one stop for the whole bar.
						tabIndex={-1}
						aria-label={tab.closeLabel ?? `${t("common:actions.close")} ${tab.label}`}
						onClick={() => close(tab)}
					>
						<Icon name="x" size="sm" />
					</button>
				) : null}
			</div>
		);
	};

	return (
		<div
			{...rest}
			ref={ref}
			role="tablist"
			aria-label={label}
			className={classNames(
				"an-tabs",
				size === "sm" && "an-tabs--sm",
				cut.start && "is-cut-start",
				cut.end && "is-cut-end",
				className,
			)}
			onScroll={(event) => {
				rest.onScroll?.(event);
				cut.measure();
			}}
			onKeyDown={(event) => {
				rest.onKeyDown?.(event);
				group.onKeyDown(event);
			}}
			onDragOver={onDragOver}
			onDrop={onDrop}
			onDragLeave={onDragLeave}
		>
			{tabs.map(draw)}
		</div>
	);
}

interface TabPanelProps extends RootProps {
	idBase: string;
	tab: string;
	/** Keeps a panel mounted but out of sight: a terminal, a live page. */
	hidden?: boolean;
	className?: string;
	children: ComponentChildren;
}

/** The view of a tab. Render only the active one, unless it must stay mounted. */
export function TabPanel({ idBase, tab, hidden, className, children, ...rest }: TabPanelProps): VNode {
	return (
		<div
			{...rest}
			role="tabpanel"
			id={`${idBase}-panel-${tab}`}
			aria-labelledby={`${idBase}-tab-${tab}`}
			hidden={hidden}
			className={className}
		>
			{children}
		</div>
	);
}
