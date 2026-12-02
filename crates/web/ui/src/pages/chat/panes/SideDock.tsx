// ── Side dock: the panes next to the chat ───────────────────
//
// A resizable column with one tab per open pane. Tabs reorder by drag (or
// Alt+Shift+arrows), close, and are kept per session. Panes stay mounted
// while their tab is in the back (a terminal keeps its scrollback); they get
// `visible: false` to pause live work. With no tab open the dock lists the
// panes it can open. On phones the dock is a full-screen sheet (CSS).

import type { TargetedDragEvent, TargetedKeyboardEvent } from "preact";
import { useRef, useState } from "preact/hooks";
import { contextMenuTrigger, MenuButton, type MenuItem, type MenuSpec } from "../../../components/ContextMenu";
import { findPane, type PaneContribution } from "../../../contrib/panes";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { shortcutText } from "../shortcut-keys";
import { paneChoices } from "./choices";
import {
	closeAllPanes,
	closeDock,
	closeOtherPanes,
	closePane,
	dockOpen,
	dockState,
	dockWidth,
	MIN_DOCK_WIDTH,
	movePane,
	openPane,
	reorderPane,
	setDockWidth,
	toggleDock,
} from "./store";

const DRAG_TYPE = "application/x-antre-pane";

function ResizeHandle() {
	const { t } = useTranslation("panes");
	const onPointerDown = (event: PointerEvent) => {
		event.preventDefault();
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const startX = event.clientX;
		const startWidth = dockWidth.value;
		const move = (moveEvent: PointerEvent) => setDockWidth(startWidth + (startX - moveEvent.clientX));
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
			handle.removeEventListener("pointercancel", up);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
		handle.addEventListener("pointercancel", up);
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: a draggable separator has no native element.
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={t("resize")}
			aria-valuemin={MIN_DOCK_WIDTH}
			aria-valuenow={dockWidth.value}
			tabIndex={0}
			className="side-dock-handle"
			onPointerDown={onPointerDown}
			onKeyDown={(event) => {
				if (event.key === "ArrowLeft") setDockWidth(dockWidth.value + 24);
				else if (event.key === "ArrowRight") setDockWidth(dockWidth.value - 24);
				else return;
				event.preventDefault();
			}}
		/>
	);
}

/** Menu entries for every pane the dock can open; picking an open one brings its tab forward. */
export function paneMenuItems(openBadge: string): MenuItem[] {
	return paneChoices().map((choice) => ({
		id: `pane-${choice.id}`,
		label: choice.title,
		icon: choice.menuIcon,
		shortcut: choice.shortcut,
		badge: choice.isOpen ? openBadge : undefined,
		onSelect: choice.select,
	}));
}

function tabMenu(pane: PaneContribution, t: (key: string) => string): MenuSpec {
	const { open } = dockState.value;
	const index = open.indexOf(pane.id);
	return {
		label: pane.title(),
		items: [
			{ id: "close", label: t("closeTab"), icon: "icon-x", onSelect: () => closePane(pane.id) },
			{
				id: "close-others",
				label: t("closeOthers"),
				disabled: open.length < 2,
				onSelect: () => closeOtherPanes(pane.id),
			},
			{
				id: "move-left",
				label: t("moveLeft"),
				separatorBefore: true,
				disabled: index <= 0,
				onSelect: () => movePane(pane.id, -1),
			},
			{
				id: "move-right",
				label: t("moveRight"),
				disabled: index >= open.length - 1,
				onSelect: () => movePane(pane.id, 1),
			},
			{ id: "close-all", label: t("closeAll"), separatorBefore: true, onSelect: closeAllPanes },
		],
	};
}

function focusTab(id: string): void {
	requestAnimationFrame(() => document.getElementById(`side-dock-tab-${id}`)?.focus());
}

/** Arrows move between tabs, Alt+Shift+arrows move the tab, Delete closes it. */
function onTabKeyDown(event: TargetedKeyboardEvent<HTMLButtonElement>, id: string): void {
	const { open } = dockState.value;
	const index = open.indexOf(id);
	const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
	if (step && event.altKey && event.shiftKey) {
		movePane(id, step);
		focusTab(id);
	} else if (step && !event.altKey) {
		const next = open[(index + step + open.length) % open.length] as string;
		openPane(next);
		focusTab(next);
	} else if (event.key === "Home" || event.key === "End") {
		const next = open[event.key === "Home" ? 0 : open.length - 1] as string;
		openPane(next);
		focusTab(next);
	} else if (event.key === "Delete") {
		closePane(id);
		const { active } = dockState.value;
		if (active) focusTab(active);
	} else {
		return;
	}
	event.preventDefault();
}

interface DockTabProps {
	pane: PaneContribution;
	active: boolean;
	dropSide: "before" | "after" | null;
	dragging: boolean;
	onDragStart: (event: TargetedDragEvent<HTMLDivElement>) => void;
	onDragEnd: () => void;
}

function DockTab({ pane, active, dropSide, dragging, onDragStart, onDragEnd }: DockTabProps) {
	const { t } = useTranslation("panes");
	const classes = [
		"side-dock-tab",
		active ? "is-active" : "",
		dragging ? "is-dragging" : "",
		dropSide ? `is-drop-${dropSide}` : "",
	];
	return (
		<div
			className={classes.filter(Boolean).join(" ")}
			data-pane-tab={pane.id}
			draggable={true}
			onDragStart={onDragStart}
			onDragEnd={onDragEnd}
			{...contextMenuTrigger(() => tabMenu(pane, t))}
		>
			<button
				type="button"
				role="tab"
				aria-selected={active}
				tabIndex={active ? 0 : -1}
				id={`side-dock-tab-${pane.id}`}
				aria-controls={`side-dock-panel-${pane.id}`}
				className="side-dock-tab__label"
				onClick={() => openPane(pane.id)}
				onKeyDown={(event) => onTabKeyDown(event, pane.id)}
				onAuxClick={(event) => {
					if (event.button === 1) closePane(pane.id);
				}}
			>
				<span className={`an-i an-i--sm ${pane.icon}`} aria-hidden="true" />
				<span className="truncate">{pane.title()}</span>
			</button>
			<button
				type="button"
				className="side-dock-tab__close"
				tabIndex={-1}
				aria-label={t("closePane", { title: pane.title() })}
				title={t("closeTab")}
				onClick={() => closePane(pane.id)}
			>
				<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
			</button>
		</div>
	);
}

/** Index among the open tabs before which a drop at `clientX` lands. */
function dropIndexAt(list: HTMLElement, clientX: number): number {
	const tabs = [...list.querySelectorAll<HTMLElement>("[data-pane-tab]")];
	const index = tabs.findIndex((tab) => {
		const rect = tab.getBoundingClientRect();
		return clientX < rect.left + rect.width / 2;
	});
	return index < 0 ? tabs.length : index;
}

function TabStrip({ openPanes, active }: { openPanes: PaneContribution[]; active: string | null }) {
	const { t } = useTranslation("panes");
	const listRef = useRef<HTMLDivElement>(null);
	const [dragId, setDragId] = useState<string | null>(null);
	const [dropIndex, setDropIndex] = useState<number | null>(null);

	const endDrag = () => {
		setDragId(null);
		setDropIndex(null);
	};
	const onDragOver = (event: TargetedDragEvent<HTMLDivElement>) => {
		if (!(dragId && listRef.current)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
		setDropIndex(dropIndexAt(listRef.current, event.clientX));
	};
	const onDrop = (event: TargetedDragEvent<HTMLDivElement>) => {
		if (!(dragId && listRef.current)) return;
		event.preventDefault();
		const index = dropIndexAt(listRef.current, event.clientX);
		const from = openPanes.findIndex((pane) => pane.id === dragId);
		reorderPane(dragId, index > from ? index - 1 : index);
		endDrag();
	};
	const dropSide = (index: number): "before" | "after" | null => {
		if (dropIndex === null || !dragId) return null;
		if (dropIndex === index) return "before";
		if (dropIndex === openPanes.length && index === openPanes.length - 1) return "after";
		return null;
	};

	return (
		<div className="side-dock-strip">
			<div
				ref={listRef}
				className="side-dock-tablist"
				role="tablist"
				aria-label={t("dockTabs")}
				onDragOver={onDragOver}
				onDrop={onDrop}
				onDragLeave={(event) => {
					if (!listRef.current?.contains(event.relatedTarget as Node | null)) setDropIndex(null);
				}}
			>
				{openPanes.map((pane, index) => (
					<DockTab
						key={pane.id}
						pane={pane}
						active={pane.id === active}
						dragging={pane.id === dragId}
						dropSide={dropSide(index)}
						onDragStart={(event) => {
							if (event.dataTransfer) {
								event.dataTransfer.effectAllowed = "move";
								event.dataTransfer.setData(DRAG_TYPE, pane.id);
								event.dataTransfer.setData("text/plain", pane.title());
							}
							setDragId(pane.id);
						}}
						onDragEnd={endDrag}
					/>
				))}
			</div>
			<MenuButton
				getMenu={() => ({ label: t("addPane"), items: paneMenuItems(t("openBadge")) })}
				label={t("addPane")}
				className="an-btn an-btn--ghost an-btn--sm an-btn--icon side-dock-add"
			>
				<span className="an-i an-i-plus an-i--sm" aria-hidden="true" />
			</MenuButton>
		</div>
	);
}

/** What an open dock without tabs shows: every pane it can open. */
function PaneChooser() {
	const { t } = useTranslation("panes");
	const choices = paneChoices();
	return (
		<section className="side-dock-empty" aria-labelledby="side-dock-empty-title">
			<h2 id="side-dock-empty-title" className="side-dock-empty__title">
				{t("chooseTitle")}
			</h2>
			<p className="side-dock-empty__hint">{t("chooseHint")}</p>
			<ul className="side-dock-choices">
				{choices.map((choice) => (
					<li key={choice.id}>
						<button type="button" className="side-dock-choice" onClick={choice.select}>
							<span className={`an-i ${choice.icon}`} aria-hidden="true" />
							<span className="side-dock-choice__title">{choice.title}</span>
							{choice.shortcut ? (
								<span className="side-dock-choice__kbd" aria-hidden="true">
									<kbd className="an-kbd">{choice.shortcut}</kbd>
								</span>
							) : null}
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

export function SideDock() {
	const { t } = useTranslation("panes");
	const { visible, open, active } = dockState.value;
	const sessionKey = activeSessionKey.value;
	if (!(visible && sessionKey)) return null;
	const openPanes = open.map(findPane).filter((pane): pane is PaneContribution => Boolean(pane));

	return (
		<aside
			className="an-pane side-dock"
			style={{ width: `${dockWidth.value}px`, flexBasis: `${dockWidth.value}px` }}
			aria-label={t("dockLabel")}
			data-testid="side-dock"
		>
			<ResizeHandle />
			<div className="an-pane__tabs side-dock-tabs">
				<TabStrip openPanes={openPanes} active={active} />
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					aria-label={t("closeDock")}
					title={`${t("closeDock")} (${shortcutText("pane-0")})`}
					onClick={closeDock}
				>
					<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
				</button>
			</div>
			{openPanes.length === 0 ? <PaneChooser /> : null}
			{openPanes.map((pane) => (
				<div
					key={`${sessionKey}:${pane.id}`}
					role="tabpanel"
					id={`side-dock-panel-${pane.id}`}
					aria-labelledby={`side-dock-tab-${pane.id}`}
					className="side-dock-panel"
					hidden={pane.id !== active}
				>
					{pane.render({ sessionKey, visible: pane.id === active })}
				</div>
			))}
		</aside>
	);
}

/** Toolbar button that shows or hides the dock. */
export function PanesToggle() {
	const { t } = useTranslation("panes");
	const isOpen = dockOpen.value;
	return (
		<button
			type="button"
			className={`an-btn an-btn--ghost an-btn--sm an-btn--icon ${isOpen ? "text-lake" : ""}`}
			aria-label={t("panes")}
			aria-pressed={isOpen}
			title={`${t(isOpen ? "closeDock" : "showDock")} (${shortcutText("pane-0")})`}
			onClick={toggleDock}
		>
			<span className="an-i an-i-pane" aria-hidden="true" />
		</button>
	);
}
