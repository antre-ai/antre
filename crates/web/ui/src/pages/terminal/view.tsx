// What the Terminal page shows around xterm. `TerminalPage.tsx` runs the shell and writes these signals.

import { signal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { useRef } from "preact/hooks";
import { StatusDot } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { useNarrow } from "../../components/ui/hooks";
import { IconButton } from "../../components/ui/IconButton";
import { keyCombination } from "../../components/ui/keys";
import { Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { Select } from "../../components/ui/Select";
import { TabBar } from "../../components/ui/Tabs";
import { tipAttributes } from "../../components/ui/Tooltip";
import { engineName } from "../../container-engine";
import { t } from "../../i18n";

export interface WindowInfo {
	id: string;
	index: number;
	name: string;
	active: boolean;
}

export interface ShellContainer {
	name: string;
	/** Its engine. */
	backend: string;
}

export type StatusLevel = "ok" | "error" | "neutral";

const TABS_ID = "terminal-window";

export interface StateText {
	/** Not the text itself, which would keep the language it was written in. */
	say: () => string;
	level: StatusLevel;
}

export const SAYS_NOTHING = (): string => "";

/** What leaves the shell, which takes Tab and Escape for itself. The same keys leave the panes of a session. */
export const LEAVE_KEYS = ["Shift", "Esc"];
/** Where the focus goes then: the first control above the shell. */
export const TARGET_ID = "terminalTarget";
export const LEAVE_HINT_ID = "terminalLeaveHint";

/** Under this, in px, the tabs need the room of the text of the button that adds one. */
const ROOM_FOR_NEW_TAB = 440;

/** Whether the shell is there, whose it is, and whether it survives a reload. */
export const connection = signal<StateText>({ say: SAYS_NOTHING, level: "neutral" });
/** What just happened: a tab was opened, a command was sent, something failed. */
export const status = signal<StateText>({ say: SAYS_NOTHING, level: "neutral" });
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
export const containers = signal<ShellContainer[]>([]);
/** The container of the shell; null for the host. */
export const target = signal<ShellContainer | null>(null);

export function resetView(): void {
	connection.value = { say: SAYS_NOTHING, level: "neutral" };
	status.value = { say: SAYS_NOTHING, level: "neutral" };
	size.value = { cols: 0, rows: 0 };
	available.value = false;
	persistent.value = false;
	windows.value = [];
	activeWindowId.value = null;
	creatingWindow.value = false;
	tmuxMissing.value = false;
	installCommand.value = "";
	containers.value = [];
	target.value = null;
}

/** What tells a container from those of the other engines. */
function containerKey({ name, backend }: ShellContainer): string {
	return `${backend}/${name}`;
}

/** With its engine only when it needs it: a session that changed engine has a container of the same name on each. */
export function containerLabel({ name, backend }: ShellContainer): string {
	const isAlone = containers.value.filter((other) => other.name === name).length < 2;
	return isAlone ? name : `${name} (${engineName(backend)})`;
}

export interface TerminalActions {
	sendControl: (action: "ctrl_c" | "clear" | "restart") => void;
	changeTarget: (container: ShellContainer | null) => void;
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
		<Page scrolls width="full" data-testid="terminal-page">
			<PageHeader
				title={t("settings:nav.items.terminal")}
				subtitle={<Connection />}
				actions={<ShellActions sendControl={actions.sendControl} />}
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-3">
				<ShellBar actions={actions} />
				<Screen screen={screen} />
				<StatusLine />
				<InstallTmux runInstall={actions.runInstall} />
			</div>
		</Page>
	);
}

function Connection(): VNode {
	const { say, level } = connection.value;
	return (
		<StatusDot id="terminalMeta" tone={level}>
			{say()}
		</StatusDot>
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
				{...tipAttributes(t("settings:terminal.sizeTitle"))}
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

function ShellBar({ actions }: { actions: TerminalActions }): VNode {
	const bar = useRef<HTMLDivElement>(null);
	const isNarrow = useNarrow(bar, ROOM_FOR_NEW_TAB);
	const host = { value: "", label: t("settings:terminal.host") };
	const options = containers.value.map((container) => ({
		value: containerKey(container),
		label: containerLabel(container),
	}));
	const changeTarget = (key: string): void =>
		actions.changeTarget(containers.value.find((container) => containerKey(container) === key) ?? null);
	return (
		<div ref={bar} className="flex flex-wrap items-center gap-2">
			<div className="flex min-w-0 items-center gap-2 max-md:basis-full">
				<label htmlFor={TARGET_ID} className="shrink-0 text-xs text-ink-muted">
					{t("settings:terminal.target")}
				</label>
				<div className="w-56 max-md:min-w-0 max-md:flex-1">
					<Select
						id={TARGET_ID}
						value={target.value ? containerKey(target.value) : host.value}
						onChange={changeTarget}
						options={[host, ...options]}
					/>
				</div>
			</div>
			<div id="terminalTabs" className="min-w-0 flex-1 basis-72 max-md:basis-0" hidden={!persistent.value}>
				<WindowTabs openWindow={actions.openWindow} />
			</div>
			<NewTabButton iconOnly={isNarrow && persistent.value} onClick={actions.createWindow} />
		</div>
	);
}

function NewTabButton({ iconOnly, onClick }: { iconOnly: boolean; onClick: () => void }): VNode {
	const label = t("settings:terminal.newTab");
	const common = {
		id: "terminalNewTab",
		icon: "plus",
		className: "ml-auto",
		busy: creatingWindow.value,
		disabled: !available.value,
		disabledReason: available.value && !persistent.value ? noTabsReason() : undefined,
		onClick,
	} as const;
	return iconOnly ? <IconButton {...common} size="md" label={label} /> : <Button {...common}>{label}</Button>;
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
	const { say, level } = status.value;
	return (
		<div className="flex min-h-5 flex-wrap items-center justify-between gap-x-3 text-xs">
			<div className={STATUS_COLOURS[level]}>
				<StatusDot id="terminalStatus" tone={level}>
					{say()}
				</StatusDot>
			</div>
			<p id={LEAVE_HINT_ID} className="text-ink-muted pointer-coarse:hidden">
				{t("settings:terminal.leaveHint", { keys: keyCombination(LEAVE_KEYS) })}
			</p>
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
