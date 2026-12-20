// ── Side dock: the panes next to the chat ───────────────────
//
// A resizable column with one tab per open pane. Tabs reorder by drag (or
// Alt+Shift+arrows), close, and are kept per session. Panes stay mounted
// while their tab is in the back (a terminal keeps its scrollback); they get
// `visible: false` to pause live work. With no tab open the dock lists the
// panes it can open. On phones the dock is a full-screen sheet (CSS).

import { useEffect } from "preact/hooks";
import { foldSidebarForPane, unfoldSidebarAfterPane } from "../../../app-shell";
import { ActionCards } from "../../../components/ui/ChoiceCards";
import { classNames } from "../../../components/ui/class-names";
import { IconButton } from "../../../components/ui/IconButton";
import { Kbd } from "../../../components/ui/Kbd";
import { focusNext, keepFocus } from "../../../components/ui/kept-focus";
import { contextMenuTrigger, MenuButton, type MenuItem, type MenuSpec } from "../../../components/ui/Menu";
import { ResizeHandle } from "../../../components/ui/ResizeHandle";
import { EmptyState } from "../../../components/ui/States";
import { TabBar, TabPanel } from "../../../components/ui/Tabs";
import { isPhone, isTouch } from "../../../components/ui/viewport";
import { findPane, type PaneContribution } from "../../../contrib/panes";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { typedText } from "../canvas/focus";
import { useEscape } from "../canvas/use-escape";
import { shortcutText } from "../shortcut-keys";
import { paneChoices } from "./choices";
import {
	closeAllPanes,
	closeDock,
	closeOtherPanes,
	closePane,
	DEFAULT_DOCK_WIDTH,
	dockFullscreen,
	dockOpen,
	dockState,
	dockWidth,
	MIN_DOCK_WIDTH,
	maxDockWidth,
	movePane,
	openPane,
	reorderPane,
	setDockWidth,
	toggleDock,
} from "./store";

export const DOCK_TABS = "side-dock";

/** Menu entries for every pane the dock can open; picking an open one brings its tab forward. */
function paneMenuItems(openBadge: string): MenuItem[] {
	return paneChoices().map((choice) => ({
		id: `pane-${choice.id}`,
		label: choice.title,
		icon: choice.icon,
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
			{ id: "close", label: t("closeTab"), icon: "x", onSelect: () => closePane(pane.id) },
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

/** What an open dock without tabs shows: every pane it can open. */
function PaneChooser() {
	const { t } = useTranslation("panes");
	const choices = paneChoices();
	return (
		<section className="side-dock-chooser" aria-labelledby="side-dock-chooser-title">
			<EmptyState
				title={<h2 id="side-dock-chooser-title">{t("chooseTitle")}</h2>}
				action={
					<ActionCards
						className="auto-rows-fr"
						label={t("chooseTitle")}
						options={choices.map((choice) => ({
							value: choice.id,
							title: choice.title,
							icon: choice.icon,
							badges:
								choice.shortcut && !isTouch() ? (
									<span aria-hidden="true">
										<Kbd>{choice.shortcut}</Kbd>
									</span>
								) : undefined,
						}))}
						onSelect={(id) => {
							choices.find((choice) => choice.id === id)?.select();
							// The card that had the focus is gone: its tab takes it.
							focusNext(`#${CSS.escape(`${DOCK_TABS}-tab-${id}`)}`);
						}}
					/>
				}
			>
				{t("chooseHint")}
			</EmptyState>
		</section>
	);
}

/** Under this width, a conversation is hard to read. */
const MIN_CHAT_WIDTH = 360;

/** Folds the sidebar while the dock leaves too little to the conversation. */
function useRoomForChat(isOpen: boolean): void {
	useEffect(() => {
		const chat = document.querySelector(".chat-column");
		if (!(isOpen && chat)) return;
		const observer = new ResizeObserver(() => {
			if (!isPhone() && chat.clientWidth < MIN_CHAT_WIDTH) foldSidebarForPane();
		});
		observer.observe(chat);
		return () => {
			observer.disconnect();
			unfoldSidebarAfterPane();
		};
	}, [isOpen]);
}

/** Drawn before the panes: the keys of the pane in front come first. */
function LeaveFullscreen(): null {
	useEscape((event) => {
		// A terminal and a remote screen are typed in too.
		const takesKeys = typedText(event.target) !== null || (event.target as Element).closest("[data-takes-keys]");
		if (!dockFullscreen.value || takesKeys) return false;
		dockFullscreen.value = false;
		return true;
	});
	return null;
}

export function SideDock() {
	const { t } = useTranslation("panes");
	const { visible, open, active } = dockState.value;
	const sessionKey = activeSessionKey.value;
	useRoomForChat(visible && !!sessionKey);
	if (!(visible && sessionKey)) return null;
	const openPanes = open.map(findPane).filter((pane): pane is PaneContribution => Boolean(pane));
	const closeLabel = t("closeDock");
	const isFullscreen = dockFullscreen.value;
	const front = openPanes.find((pane) => pane.id === active);

	return (
		<aside
			ref={keepFocus}
			className={classNames("side-dock", isFullscreen && "side-dock--fullscreen")}
			style={{ "--dock-width": `${dockWidth.value}px` }}
			aria-label={t("dockLabel")}
			data-testid="side-dock"
		>
			<LeaveFullscreen />
			{isFullscreen ? null : (
				<ResizeHandle
					label={t("resize")}
					side="left"
					width={dockWidth.value}
					min={MIN_DOCK_WIDTH}
					max={maxDockWidth()}
					defaultWidth={DEFAULT_DOCK_WIDTH}
					onResize={setDockWidth}
				/>
			)}
			<div className="side-tabs">
				{openPanes.length > 0 ? (
					<TabBar
						size="sm"
						className="self-stretch"
						label={t("dockTabs")}
						idBase={DOCK_TABS}
						tabs={openPanes.map((pane) => ({
							id: pane.id,
							label: pane.title(),
							icon: pane.icon,
							onClose: () => closePane(pane.id),
							closeLabel: t("closePane", { title: pane.title() }),
						}))}
						active={active}
						onChange={openPane}
						onReorder={reorderPane}
						tabAttributes={(id) => {
							const pane = findPane(id);
							return { "data-pane-tab": id, ...contextMenuTrigger(() => (pane ? tabMenu(pane, t) : null)) };
						}}
					/>
				) : null}
				<MenuButton
					icon="plus"
					label={t("addPane")}
					getMenu={() => ({ label: t("addPane"), items: paneMenuItems(t("openBadge")) })}
				/>
				{front ? <MenuButton className="ml-auto" label={t("paneActions")} getMenu={() => tabMenu(front, t)} /> : null}
				{/* On a phone the dock already fills the screen. */}
				<div className={classNames("hidden md:block", !front && "ml-auto")}>
					<IconButton
						icon={isFullscreen ? "shrink" : "expand"}
						label={t(isFullscreen ? "exitFullscreen" : "fullscreen")}
						onClick={() => (dockFullscreen.value = !isFullscreen)}
					/>
				</div>
				<IconButton
					className={front ? undefined : "max-md:ml-auto"}
					icon="x"
					label={closeLabel}
					title={`${closeLabel} (${shortcutText("pane-0")})`}
					onClick={() => {
						closeDock();
						document.querySelector<HTMLElement>("#panesToggleMount button")?.focus();
					}}
				/>
			</div>
			{openPanes.length === 0 ? <PaneChooser /> : null}
			{openPanes.map((pane) => (
				<TabPanel
					key={`${sessionKey}:${pane.id}`}
					idBase={DOCK_TABS}
					tab={pane.id}
					className="side-dock-panel"
					hidden={pane.id !== active}
				>
					{pane.render({ sessionKey, visible: pane.id === active })}
				</TabPanel>
			))}
		</aside>
	);
}

/** Toolbar button that shows or hides the dock. */
export function PanesToggle() {
	const { t } = useTranslation("panes");
	const isOpen = dockOpen.value;
	return (
		<IconButton
			icon="pane"
			label={t("panes")}
			title={`${t(isOpen ? "closeDock" : "showDock")} (${shortcutText("pane-0")})`}
			pressed={isOpen}
			onClick={toggleDock}
		/>
	);
}
