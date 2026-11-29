// ── Side dock: the panes next to the chat ───────────────────
//
// A resizable column of tabs, one per open pane. Panes stay mounted while
// their tab is in the back (a terminal keeps its scrollback); they get
// `visible: false` to pause live work. On phones the dock is a full-screen
// sheet (CSS).

import { contextMenuTrigger, MenuButton, type MenuItem, type MenuSpec } from "../../../components/ContextMenu";
import { findPane, type PaneContribution } from "../../../contrib/panes";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { shortcutText } from "../shortcut-keys";
import {
	closeDock,
	closeOtherPanes,
	closePane,
	dockState,
	dockWidth,
	MIN_DOCK_WIDTH,
	movePane,
	openPane,
	paneList,
	setDockWidth,
} from "./store";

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

/** Menu entries that open each registered pane. */
export function paneMenuItems(): MenuItem[] {
	const { open, active } = dockState.value;
	return paneList.value.map((pane) => ({
		id: `pane-${pane.id}`,
		label: pane.title(),
		icon: pane.menuIcon,
		checked: open.includes(pane.id) && active === pane.id,
		description: pane.shortcutDigit ? shortcutText(`pane-${pane.shortcutDigit}`) : undefined,
		onSelect: () => openPane(pane.id),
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
			{ id: "close-all", label: t("closeAll"), separatorBefore: true, onSelect: closeDock },
		],
	};
}

function DockTab({ pane, active }: { pane: PaneContribution; active: boolean }) {
	const { t } = useTranslation("panes");
	return (
		<div className={`side-dock-tab ${active ? "is-active" : ""}`} {...contextMenuTrigger(() => tabMenu(pane, t))}>
			<button
				type="button"
				role="tab"
				aria-selected={active}
				id={`side-dock-tab-${pane.id}`}
				aria-controls={`side-dock-panel-${pane.id}`}
				className="side-dock-tab__label"
				onClick={() => openPane(pane.id)}
			>
				<span className={`an-i an-i--sm ${pane.icon}`} aria-hidden="true" />
				<span className="truncate">{pane.title()}</span>
			</button>
			<button
				type="button"
				className="side-dock-tab__close"
				aria-label={t("closePane", { title: pane.title() })}
				title={t("closeTab")}
				onClick={() => closePane(pane.id)}
			>
				<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
			</button>
		</div>
	);
}

export function SideDock() {
	const { t } = useTranslation("panes");
	const { open, active } = dockState.value;
	const sessionKey = activeSessionKey.value;
	if (open.length === 0 || !sessionKey) return null;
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
				<div className="side-dock-tablist" role="tablist" aria-label={t("dockTabs")}>
					{openPanes.map((pane) => (
						<DockTab key={pane.id} pane={pane} active={pane.id === active} />
					))}
				</div>
				<MenuButton
					getMenu={() => ({ label: t("addPane"), items: paneMenuItems() })}
					label={t("addPane")}
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
				>
					<span className="an-i an-i-plus an-i--sm" aria-hidden="true" />
				</MenuButton>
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

/** Toolbar button listing the panes. */
export function PanesToggle() {
	const { t } = useTranslation("panes");
	const isOpen = dockState.value.open.length > 0;
	return (
		<MenuButton
			getMenu={() => ({
				label: t("panes"),
				items: [
					...paneMenuItems(),
					...(isOpen ? [{ id: "close-dock", label: t("closeDock"), separatorBefore: true, onSelect: closeDock }] : []),
				],
			})}
			label={t("panes")}
			className={`an-btn an-btn--ghost an-btn--sm an-btn--icon ${isOpen ? "text-lake" : ""}`}
		>
			<span className="an-i an-i-pane" aria-hidden="true" />
		</MenuButton>
	);
}
