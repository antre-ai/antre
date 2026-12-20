// ── Side panes: core registrations, mounting and shortcuts ──

import { effect } from "@preact/signals";
import { render } from "preact";
import { isFocusLost } from "../../../components/ui/kept-focus";
import type { MenuItem } from "../../../components/ui/Menu";
import { registerPane } from "../../../contrib/panes";
import * as gon from "../../../gon";
import { t } from "../../../i18n";
import { ModStatusStrip } from "../../../mods/ModStatus";
import { mountModPanes } from "../../../mods/panes";
import { setPanelOpener } from "../../../mods/store";
import * as S from "../../../state";
import { activeSessionKey } from "../../../stores/session-store";
import { paneOpen as canvasOpen, closePane as closeCanvasPane } from "../canvas/store";
import { isMac } from "../shortcut-keys";
import { registerToolCardAction } from "../transcript/message-menu";
import type { ToolItem } from "../transcript/model";
import { BrowserPane } from "./browser/BrowserPane";
import { diffRequest } from "./changes/api";
import { ChangesPane } from "./changes/ChangesPane";
import { DesktopPane } from "./desktop/DesktopPane";
import { EmulatorsPane } from "./emulators/EmulatorsPane";
import { revealRequest } from "./files/api";
import { FilesPane } from "./files/FilesPane";
import { setFilesPaneOpener } from "./files/preview";
import { GitHeader } from "./git/GitHeader";
import { DOCK_TABS, PanesToggle, SideDock } from "./SideDock";
import { trackSessionPanes } from "./session/session-panes";
import { SIDE_QUESTIONS_PANE, SideQuestionsPane } from "./session/side-questions";
import {
	closeDock,
	closePane,
	cycleActivePane,
	dockOpen,
	dockState,
	followSession,
	openPane,
	toggleDock,
	togglePane,
} from "./store";
import { TerminalPane } from "./terminal/TerminalPane";

export const TERMINAL_PANE = "core/pane.terminal";
export const FILES_PANE = "core/pane.files";
export const CHANGES_PANE = "core/pane.changes";
export const BROWSER_PANE = "core/pane.browser";
export const EMULATORS_PANE = "core/pane.emulators";
export const DESKTOP_PANE = "core/pane.desktop";

const MOUNTS = ["sideDockMount", "panesToggleMount", "gitStatusMount", "modStatusMount"] as const;
const FILE_TOOLS = new Set(["Read", "Edit", "Write", "MultiEdit"]);

let disposers: (() => void)[] = [];

/** Device panes exist only when the host offers them (`gon.previews`). */
function registerDevicePanes(): void {
	const previews = gon.get("previews");
	if (previews?.emulators) {
		registerPane({
			id: EMULATORS_PANE,
			title: () => t("panes:emulatorsPane"),
			icon: "smartphone",
			order: 60,
			shortcutDigit: "6",
			render: (context) => <EmulatorsPane {...context} />,
		});
		DIGIT_PANES.Digit6 = EMULATORS_PANE;
	}
	if (previews?.desktop) {
		registerPane({
			id: DESKTOP_PANE,
			title: () => t("panes:desktopPane"),
			icon: "monitor",
			order: 70,
			shortcutDigit: "7",
			render: (context) => <DesktopPane {...context} />,
		});
		DIGIT_PANES.Digit7 = DESKTOP_PANE;
	}
}

function registerCorePanes(): void {
	registerDevicePanes();
	[
		registerPane({
			id: TERMINAL_PANE,
			title: () => t("panes:terminal"),
			icon: "terminal",
			order: 10,
			shortcutDigit: "1",
			render: (context) => <TerminalPane {...context} />,
		}),
		registerPane({
			id: FILES_PANE,
			title: () => t("panes:files"),
			icon: "folder",
			order: 20,
			shortcutDigit: "2",
			render: (context) => <FilesPane {...context} />,
		}),
		registerPane({
			id: CHANGES_PANE,
			title: () => t("panes:changes"),
			icon: "diff",
			order: 30,
			shortcutDigit: "3",
			render: (context) => <ChangesPane {...context} />,
		}),
		registerPane({
			id: SIDE_QUESTIONS_PANE,
			title: () => t("panes:sideQuestions"),
			icon: "chat",
			order: 50,
			shortcutDigit: "5",
			render: () => <SideQuestionsPane />,
		}),
		registerPane({
			id: BROWSER_PANE,
			title: () => t("panes:browser"),
			icon: "globe",
			order: 40,
			shortcutDigit: "4",
			render: (context) => <BrowserPane {...context} />,
		}),
	];
}

function toolFilePath(item: ToolItem): string | null {
	if (!FILE_TOOLS.has(item.name)) return null;
	const path = item.args.file_path ?? item.args.path;
	return typeof path === "string" && path ? path : null;
}

function fileToolActions(item: ToolItem): MenuItem[] {
	const path = toolFilePath(item);
	const sessionKey = activeSessionKey.value;
	if (!(path && sessionKey)) return [];
	return [
		{
			id: "reveal-in-files",
			label: t("panes:revealInFiles"),
			icon: "folder",
			separatorBefore: true,
			onSelect: () => {
				revealRequest.value = { sessionKey, path, nonce: Date.now() };
				openPane(FILES_PANE);
			},
		},
		...(item.name === "Read"
			? []
			: [
					{
						id: "open-diff",
						label: t("panes:openDiff"),
						icon: "diff" as const,
						onSelect: () => {
							diffRequest.value = { sessionKey, absolutePath: path, nonce: Date.now() };
							openPane(CHANGES_PANE);
						},
					},
				]),
	];
}

const DIGIT_PANES: Record<string, string> = {
	Digit1: TERMINAL_PANE,
	Digit2: FILES_PANE,
	Digit3: CHANGES_PANE,
	Digit4: BROWSER_PANE,
	Digit5: SIDE_QUESTIONS_PANE,
};

function closeActiveTab(): void {
	const { visible, active } = dockState.value;
	if (visible && active) closePane(active);
}

/** Mod+Alt shortcuts, keyed on the physical key: Alt changes `key` on macOS layouts. */
const DOCK_KEYS: Record<string, () => void> = {
	Digit0: toggleDock,
	BracketLeft: () => cycleActivePane(-1),
	BracketRight: () => cycleActivePane(1),
	KeyW: closeActiveTab,
};

/** A shortcut can hide the pane that has the focus: the keyboard goes on from the tab in front, else from the message. */
function keepKeyboard(): void {
	requestAnimationFrame(() => {
		// The browser has not taken the focus back yet from what has just been hidden.
		if (!isFocusLost() && document.activeElement?.checkVisibility()) return;
		const { visible, active } = dockState.value;
		const tab = visible && active ? document.getElementById(`${DOCK_TABS}-tab-${active}`) : null;
		(tab ?? document.getElementById("chatInput"))?.focus();
	});
}

function onKeyDown(event: KeyboardEvent): void {
	if (event.defaultPrevented || event.isComposing || !event.altKey || event.shiftKey) return;
	const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
	if (!mod) return;
	const pane = DIGIT_PANES[event.code];
	const action = DOCK_KEYS[event.code];
	if (pane) togglePane(pane);
	else if (action) action();
	else return;
	keepKeyboard();
	event.preventDefault();
	event.stopPropagation();
}

let coreRegistered = false;

export function mountPanes(): void {
	// Core panes live for the whole page, like a bundled mod; the chat page
	// mounts and unmounts as you navigate.
	if (!coreRegistered) {
		registerCorePanes();
		registerToolCardAction(fileToolActions);
		mountModPanes();
		setPanelOpener(openPane);
		setFilesPaneOpener(() => openPane(FILES_PANE));
		coreRegistered = true;
	}
	disposers = [];
	const dock = S.$("sideDockMount");
	const toggle = S.$("panesToggleMount");
	if (dock) render(<SideDock />, dock);
	if (toggle) render(<PanesToggle />, toggle);
	const git = S.$("gitStatusMount");
	if (git) render(<GitHeader />, git);
	const modStatus = S.$("modStatusMount");
	if (modStatus) render(<ModStatusStrip />, modStatus);
	disposers.push(effect(() => followSession(activeSessionKey.value)));
	disposers.push(trackSessionPanes());
	// The design preview and the dock share the space to the right of the chat.
	disposers.push(
		effect(() => {
			if (dockOpen.value && canvasOpen.peek()) closeCanvasPane();
		}),
	);
	disposers.push(
		effect(() => {
			if (canvasOpen.value && dockState.peek().visible) closeDock();
		}),
	);
	window.addEventListener("keydown", onKeyDown, true);
	disposers.push(() => window.removeEventListener("keydown", onKeyDown, true));
}

export function unmountPanes(): void {
	for (const dispose of disposers.reverse()) dispose();
	disposers = [];
	for (const id of MOUNTS) {
		const mount = S.$(id);
		if (mount) render(null, mount);
	}
}
