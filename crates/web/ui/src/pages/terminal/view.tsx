// What the Terminal page shows around xterm. `TerminalPage.tsx` runs the shell and writes these signals.

import { signal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { StatusDot } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions, PageHeader } from "../../components/ui/Card";
import { Page } from "../../components/ui/Page";
import { Select } from "../../components/ui/Select";
import { TabBar } from "../../components/ui/Tabs";
import { t } from "../../i18n";

export interface WindowInfo {
	id: string;
	index: number;
	name: string;
	active: boolean;
}

export type StatusLevel = "ok" | "error" | "neutral";

const TABS_ID = "terminal-window";

export const status = signal<{ text: string; level: StatusLevel }>({ text: "", level: "neutral" });
/** Who runs the shell, and whether it survives a reload. */
export const meta = signal("");
export const hint = signal("");
export const size = signal({ cols: 0, rows: 0 });
export const available = signal(false);
/** tmux keeps the shell: it has windows, and one can be added. */
export const persistent = signal(false);
export const windows = signal<WindowInfo[]>([]);
export const activeWindowId = signal<string | null>(null);
export const creatingWindow = signal(false);
/** The command that installs tmux, when it is missing and can be installed. */
export const install = signal({ command: "", firstTime: false });
/** Running containers a shell can be opened in. */
export const containers = signal<string[]>([]);
/** The container of the shell; empty for the host. */
export const target = signal("");

export function resetView(): void {
	status.value = { text: "", level: "neutral" };
	meta.value = "";
	hint.value = t("settings:terminal.hint");
	size.value = { cols: 0, rows: 0 };
	available.value = false;
	persistent.value = false;
	windows.value = [];
	activeWindowId.value = null;
	creatingWindow.value = false;
	install.value = { command: "", firstTime: false };
	containers.value = [];
	target.value = "";
}

export interface TerminalActions {
	sendControl: (action: "ctrl_c" | "clear" | "restart") => void;
	changeTarget: (container: string) => void;
	openWindow: (id: string) => void;
	createWindow: () => void;
	runInstall: () => void;
	copyInstall: () => void;
}

interface TerminalViewProps {
	actions: TerminalActions;
	/** The element xterm draws in. */
	screen: RefObject<HTMLElement | null>;
}

export function TerminalView({ actions, screen }: TerminalViewProps): VNode {
	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="terminal-page">
			<Page width="full" className="flex-[1_0_auto]">
				<PageHeader
					title={t("settings:nav.items.terminal")}
					subtitle={<span id="terminalMeta">{meta.value}</span>}
					actions={<ShellActions sendControl={actions.sendControl} />}
				/>
				<div className="flex min-w-0 flex-1 flex-col gap-3">
					<WindowsBar actions={actions} />
					<Screen screen={screen} />
					<StatusLine />
					<p id="terminalHint" className="text-xs text-ink-muted">
						{hint.value}
					</p>
					<InstallTmux actions={actions} />
				</div>
			</Page>
		</div>
	);
}

function ShellActions({ sendControl }: Pick<TerminalActions, "sendControl">): VNode {
	const { cols, rows } = size.value;
	const known = cols > 0 && rows > 0;
	const disabled = !available.value;
	return (
		<>
			<span
				id="terminalSize"
				title={t("settings:terminal.sizeTitle")}
				className="font-code text-xs text-ink-muted tabular-nums"
			>
				{known ? `${cols}\u00d7${rows}` : "\u2014\u00d7\u2014"}
			</span>
			<Button
				id="terminalCtrlC"
				size="sm"
				title={t("settings:terminal.sendKey", { key: "Ctrl+C" })}
				disabled={disabled}
				onClick={() => sendControl("ctrl_c")}
			>
				Ctrl+C
			</Button>
			<Button
				id="terminalClear"
				size="sm"
				icon="eraser"
				title={t("settings:terminal.sendKey", { key: "Ctrl+L" })}
				disabled={disabled}
				onClick={() => sendControl("clear")}
			>
				{t("settings:terminal.clear")}
			</Button>
			<Button id="terminalRestart" size="sm" icon="refresh" disabled={disabled} onClick={() => sendControl("restart")}>
				{t("settings:terminal.restart")}
			</Button>
		</>
	);
}

function windowLabel({ index, name }: WindowInfo): string {
	return `${index}: ${name.trim() || "shell"}`;
}

function WindowsBar({ actions }: { actions: TerminalActions }): VNode {
	const host = { value: "", label: t("settings:terminal.host") };
	return (
		<div className="flex flex-wrap items-center gap-2">
			<div className="w-44 max-md:w-full">
				<Select
					id="terminalTarget"
					aria-label={t("settings:terminal.target")}
					value={target.value}
					onChange={actions.changeTarget}
					options={[host, ...containers.value.map((name) => ({ value: name, label: name }))]}
				/>
			</div>
			<div id="terminalTabs" className="flex min-w-0 flex-1 items-center">
				<WindowTabs openWindow={actions.openWindow} />
			</div>
			<Button
				id="terminalNewTab"
				icon="plus"
				busy={creatingWindow.value}
				disabled={!(persistent.value && available.value)}
				onClick={actions.createWindow}
			>
				{t("settings:terminal.newTab")}
			</Button>
		</div>
	);
}

function WindowTabs({ openWindow }: Pick<TerminalActions, "openWindow">): VNode {
	if (!(persistent.value && windows.value.length)) {
		return (
			<span className="text-xs text-ink-muted">
				{persistent.value ? t("settings:terminal.noWindows") : t("settings:terminal.tmuxUnavailable")}
			</span>
		);
	}
	return (
		<TabBar
			className="flex-1"
			label={t("settings:terminal.tmuxWindows")}
			idBase={TABS_ID}
			activation="manual"
			tabs={windows.value.map((window) => ({ id: window.id, label: windowLabel(window) }))}
			active={activeWindowId.value}
			onChange={openWindow}
		/>
	);
}

/** One box for every window: xterm stays in it. It is the panel of the tab shown, when there are tabs. */
function Screen({ screen }: Pick<TerminalViewProps, "screen">): VNode {
	const { value: tab } = activeWindowId;
	const shown = persistent.value && windows.value.some(({ id }) => id === tab);
	const panel = shown
		? { role: "tabpanel" as const, id: `${TABS_ID}-panel-${tab}`, "aria-labelledby": `${TABS_ID}-tab-${tab}` }
		: {};
	return (
		<div {...panel} className="terminal-screen">
			<section
				ref={screen}
				id="terminalOutput"
				aria-label={t("settings:terminal.output")}
				className="terminal-output"
			/>
		</div>
	);
}

const STATUS_COLOURS: Record<StatusLevel, string> = {
	ok: "text-state-ok",
	error: "text-state-error",
	neutral: "text-ink-muted",
};

function StatusLine(): VNode {
	const { text, level } = status.value;
	return (
		<div id="terminalStatus" className={`flex min-h-5 items-center gap-2 text-xs ${STATUS_COLOURS[level]}`}>
			{text ? <StatusDot tone={level} /> : null}
			<span className="min-w-0 wrap-anywhere">{text}</span>
		</div>
	);
}

function InstallTmux({ actions }: { actions: TerminalActions }): VNode {
	const { command, firstTime } = install.value;
	return (
		<div id="terminalHintActions" hidden={!command}>
			<Actions>
				<code id="terminalInstallCommand" className="font-code text-xs wrap-anywhere">
					{command}
				</code>
				<Button id="terminalCopyInstall" size="sm" icon="copy" onClick={actions.copyInstall}>
					{t("common:actions.copy")}
				</Button>
				<Button id="terminalInstallTmux" size="sm" variant="primary" icon="play" onClick={actions.runInstall}>
					{firstTime ? t("settings:terminal.runInstallFirst") : t("settings:terminal.runInstall")}
				</Button>
			</Actions>
		</div>
	);
}
