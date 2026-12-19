// What the Terminal page shows around xterm. `TerminalPage.tsx` runs the shell and writes these signals.

import { signal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { StatusDot } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { classNames } from "../../components/ui/class-names";
import { Notice } from "../../components/ui/Notice";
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

interface StateText {
	text: string;
	level: StatusLevel;
}

/** Whether the shell is there, whose it is, and whether it survives a reload. */
export const connection = signal<StateText>({ text: "", level: "neutral" });
/** What just happened: a tab was opened, a command was sent, something failed. */
export const status = signal<StateText>({ text: "", level: "neutral" });
export const size = signal({ cols: 0, rows: 0 });
export const available = signal(false);
/** tmux keeps the shell: it has windows, and one can be added. */
export const persistent = signal(false);
export const windows = signal<WindowInfo[]>([]);
export const activeWindowId = signal<string | null>(null);
export const creatingWindow = signal(false);
/** The host has no tmux, so its shell ends with the page. */
export const tmuxMissing = signal(false);
/** The command that installs tmux on this system, when there is one. */
export const installCommand = signal("");
/** Running containers a shell can be opened in. */
export const containers = signal<string[]>([]);
/** The container of the shell; empty for the host. */
export const target = signal("");

export function resetView(): void {
	connection.value = { text: "", level: "neutral" };
	status.value = { text: "", level: "neutral" };
	size.value = { cols: 0, rows: 0 };
	available.value = false;
	persistent.value = false;
	windows.value = [];
	activeWindowId.value = null;
	creatingWindow.value = false;
	tmuxMissing.value = false;
	installCommand.value = "";
	containers.value = [];
	target.value = "";
}

export interface TerminalActions {
	sendControl: (action: "ctrl_c" | "clear" | "restart") => void;
	changeTarget: (container: string) => void;
	openWindow: (id: string) => void;
	createWindow: () => void;
	runInstall: () => void;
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
					subtitle={<Connection />}
					actions={<ShellActions sendControl={actions.sendControl} />}
				/>
				<div className="flex min-w-0 flex-1 flex-col gap-3">
					<WindowsBar actions={actions} />
					<Screen screen={screen} />
					<StatusLine />
					<InstallTmux runInstall={actions.runInstall} />
				</div>
			</Page>
		</div>
	);
}

function Connection(): VNode {
	const { text, level } = connection.value;
	return (
		<span id="terminalMeta" role="status" className="inline-flex items-center gap-2">
			{text ? <StatusDot tone={level} /> : null}
			{text}
		</span>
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
			<div
				className={classNames("flex items-center gap-2", persistent.value ? "max-md:w-full" : "min-w-0 max-md:flex-1")}
			>
				<label htmlFor="terminalTarget" className="shrink-0 text-xs text-ink-muted">
					{t("settings:terminal.target")}
				</label>
				<div className="w-56 max-md:min-w-0 max-md:flex-1">
					<Select
						id="terminalTarget"
						value={target.value}
						onChange={actions.changeTarget}
						options={[host, ...containers.value.map((name) => ({ value: name, label: name }))]}
					/>
				</div>
			</div>
			<div id="terminalTabs" hidden={!persistent.value} className="flex min-w-0 flex-1 items-center">
				<WindowTabs openWindow={actions.openWindow} />
			</div>
			<Button
				id="terminalNewTab"
				className="ml-auto"
				icon="plus"
				busy={creatingWindow.value}
				disabled={!available.value}
				disabledReason={available.value && !persistent.value ? noTabsReason() : undefined}
				onClick={actions.createWindow}
			>
				{t("settings:terminal.newTab")}
			</Button>
		</div>
	);
}

function noTabsReason(): string {
	return target.value ? t("settings:terminal.tabsOnHost") : t("settings:terminal.tabsNeedTmux");
}

function WindowTabs({ openWindow }: Pick<TerminalActions, "openWindow">): VNode | null {
	if (!persistent.value) return null;
	if (windows.value.length === 0) {
		return <span className="text-xs text-ink-muted">{t("settings:terminal.noWindows")}</span>;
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
		<div
			id="terminalStatus"
			role="status"
			className={`flex min-h-5 items-center gap-2 text-xs ${STATUS_COLOURS[level]}`}
		>
			{text ? <StatusDot tone={level} /> : null}
			<span className="min-w-0 wrap-anywhere">{text}</span>
		</div>
	);
}

function InstallTmux({ runInstall }: Pick<TerminalActions, "runInstall">): VNode {
	const { value: command } = installCommand;
	return (
		<div id="terminalHintActions" hidden={!tmuxMissing.value}>
			<Notice
				tone="neutral"
				live="off"
				title={t("settings:terminal.tmuxTitle")}
				actions={
					<Button id="terminalInstallTmux" size="sm" icon="play" hidden={!command} onClick={runInstall}>
						{t("settings:terminal.runInstall")}
					</Button>
				}
			>
				<div className="flex flex-col gap-2">
					<p>{t("settings:terminal.tmuxText")}</p>
					{command ? <CodeBlock wrap label={t("images:installCommand")} text={command} /> : null}
				</div>
			</Notice>
		</div>
	);
}
