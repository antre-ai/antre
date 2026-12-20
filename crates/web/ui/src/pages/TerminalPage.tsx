// Settings › Terminal (host shell via PTY + xterm.js over WebSocket)
//
// This file runs the xterm.js instance and the WebSocket to the server, and
// tells `terminal/view.tsx` what to show around them.

import type { ITerminalOptions } from "@xterm/xterm";
import { createRef, render } from "preact";
import { t } from "../i18n";
import { fetchOrThrow, withReason } from "../refusal";
import { followTheme, terminalColours } from "../terminal-theme";
import type { StateText, StatusLevel, WindowInfo } from "./terminal/view";
import * as view from "./terminal/view";

// ── Types ────────────────────────────────────────────────────

interface ReadyPayload {
	available: boolean;
	persistenceEnabled: boolean;
	persistenceAvailable: boolean;
	activeWindowId?: string;
	tmuxInstallCommand?: string;
	user?: string;
}

interface TerminalMessage {
	type: string;
	data?: string;
	encoding?: string;
	text?: string;
	level?: string;
	error?: string;
	windowId?: string;
	windows?: unknown[];
	activeWindowId?: string;
	available?: boolean;
	persistenceEnabled?: boolean;
	persistenceAvailable?: boolean;
	tmuxInstallCommand?: string;
	user?: string;
}

interface SocketMessage {
	type: string;
	[key: string]: unknown;
}

interface WindowsPayload {
	windows?: unknown[];
	activeWindowId?: string;
	available?: boolean;
	window?: { id?: string };
	windowId?: string;
}

type TerminalCtorType = new (opts: ITerminalOptions) => XtermInstance;
type FitAddonCtorType = new () => FitAddonInstance;

interface XtermInstance {
	cols: number;
	rows: number;
	options: ITerminalOptions;
	buffer: { active: { baseY: number; viewportY: number } };
	parser: { registerOscHandler: (code: number, handler: () => boolean) => { dispose: () => void } };
	loadAddon: (addon: FitAddonInstance) => void;
	open: (el: HTMLElement) => void;
	textarea?: HTMLTextAreaElement;
	attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => void;
	onData: (handler: (data: string) => void) => { dispose: () => void };
	onResize: (handler: (size: { cols: number; rows: number }) => void) => { dispose: () => void };
	write: (data: string | Uint8Array, callback?: () => void) => void;
	reset: () => void;
	focus: () => void;
	scrollToBottom: () => void;
	dispose: () => void;
}

interface FitAddonInstance {
	fit: () => void;
}

// ── Module state ─────────────────────────────────────────────

let _container: HTMLElement | null = null;
let resizeObserver: ResizeObserver | null = null;
let stopFollowingTheme: (() => void) | null = null;
let fitRaf = 0;
let windowResizeListener: (() => void) | null = null;
let fontsReadyListener: (() => void) | null = null;
let resizeSettleTimers: ReturnType<typeof setTimeout>[] = [];

let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let socket: WebSocket | null = null;
let shuttingDown = false;

let inputFlushTimer: ReturnType<typeof setTimeout> | null = null;
let pendingInput = "";
let windowsRefreshTimer: ReturnType<typeof setInterval> | null = null;

const screen = createRef<HTMLElement>();

let xterm: XtermInstance | null = null;
let fitAddon: FitAddonInstance | null = null;
let xtermDataDisposable: { dispose: () => void } | null = null;
let xtermResizeDisposable: { dispose: () => void } | null = null;
let TerminalCtorRef: TerminalCtorType | null = null;
let FitAddonCtorRef: FitAddonCtorType | null = null;
let oscHandlerDisposables: { dispose: () => void }[] = [];

let lastSentCols = 0;
let lastSentRows = 0;
let pendingWindowId: string | null = null;
/** What the page said when it last asked for a shell. */
let statusBeforeShell: StateText | null = null;

const RECONNECT_DELAY_MS = 800;
const INPUT_FLUSH_MS = 16;
const WINDOW_REFRESH_MS = 2000;
const MAX_INPUT_CHUNK = 512;

function clearObservers(): void {
	if (resizeObserver) {
		resizeObserver.disconnect();
		resizeObserver = null;
	}
	stopFollowingTheme?.();
	stopFollowingTheme = null;
	if (windowResizeListener) {
		window.removeEventListener("resize", windowResizeListener);
		windowResizeListener = null;
	}
	if (fontsReadyListener && typeof document !== "undefined" && document.fonts?.removeEventListener) {
		document.fonts.removeEventListener("loadingdone", fontsReadyListener);
		fontsReadyListener = null;
	}
}

function clearScheduledFit(): void {
	if (fitRaf) {
		cancelAnimationFrame(fitRaf);
		fitRaf = 0;
	}
}
function clearReconnectTimer(): void {
	if (reconnectTimer) {
		clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
}
function clearResizeSettleTimers(): void {
	for (const timer of resizeSettleTimers) clearTimeout(timer);
	resizeSettleTimers = [];
}
function clearInputQueue(): void {
	if (inputFlushTimer) {
		clearTimeout(inputFlushTimer);
		inputFlushTimer = null;
	}
	pendingInput = "";
}
function clearWindowsRefreshTimer(): void {
	if (windowsRefreshTimer) {
		clearInterval(windowsRefreshTimer);
		windowsRefreshTimer = null;
	}
}

function setStatus(say: StateText["say"], level: StatusLevel = "neutral"): void {
	view.status.value = { say, level };
}

function setConnection(say: StateText["say"], level: StatusLevel = "neutral"): void {
	view.connection.value = { say, level };
}

interface RawWindowPayload {
	id?: string;
	index?: number;
	name?: string;
	active?: boolean;
}

function normalizeWindowPayload(payloadWindow: unknown): WindowInfo | null {
	if (!(payloadWindow && typeof payloadWindow === "object")) return null;
	const pw = payloadWindow as RawWindowPayload;
	const id = typeof pw.id === "string" ? pw.id.trim() : "";
	if (!id) return null;
	const index = Number(pw.index);
	if (!Number.isFinite(index) || index < 0) return null;
	const name = typeof pw.name === "string" ? pw.name : "";
	return { id, index: Math.floor(index), name, active: pw.active === true };
}

function chooseActiveWindow(
	windows: WindowInfo[],
	preferred: string | null,
	payloadActive: string | null,
): string | null {
	if (!windows.length) return null;
	for (const c of [preferred, payloadActive, view.activeWindowId.value]) {
		if (c && windows.some((w) => w.id === c)) return c;
	}
	const active = windows.find((w) => w.active);
	return active ? active.id : windows[0].id;
}

function applyWindowsState(payload: WindowsPayload, preferred: string | null): void {
	const next: WindowInfo[] = [];
	for (const raw of Array.isArray(payload?.windows) ? payload.windows : []) {
		const p = normalizeWindowPayload(raw);
		if (p) next.push(p);
	}
	next.sort((a, b) => a.index - b.index);
	view.windows.value = next;
	const pa =
		typeof payload?.activeWindowId === "string" && payload.activeWindowId.trim() ? payload.activeWindowId.trim() : null;
	view.activeWindowId.value = chooseActiveWindow(next, preferred, pa);
}

/** Asks the windows of the host, or a new one with a POST. */
async function askTerminalWindows(init: RequestInit): Promise<WindowsPayload> {
	const response = await fetchOrThrow("/api/terminal/windows", init);
	return response.json().catch(() => ({}));
}

async function refreshTerminalWindows(opts?: { preferredWindowId?: string | null; silent?: boolean }): Promise<void> {
	const preferred = opts?.preferredWindowId || pendingWindowId || null;
	try {
		const p = await askTerminalWindows({ headers: { Accept: "application/json" } });
		// A container was chosen meanwhile, and these are the windows of the host.
		if (view.target.value) return;
		view.persistent.value = p?.available === true;
		applyWindowsState(p, preferred);
		if (pendingWindowId && view.activeWindowId.value === pendingWindowId) pendingWindowId = null;
		if (!view.persistent.value) clearWindowsRefreshTimer();
	} catch (e) {
		if (!opts?.silent) setStatus(() => withReason(t("common:errors.terminalRefreshFailed"), e), "error");
	}
}

function startWindowsRefreshLoop(): void {
	clearWindowsRefreshTimer();
	if (!view.persistent.value) return;
	windowsRefreshTimer = setInterval(() => {
		void refreshTerminalWindows({ silent: true });
	}, WINDOW_REFRESH_MS);
}

function sendSocketMessage(payload: SocketMessage): boolean {
	if (!(socket && socket.readyState === WebSocket.OPEN)) return false;
	try {
		socket.send(JSON.stringify(payload));
		return true;
	} catch {
		return false;
	}
}

function sendResizeIfChanged(force?: boolean): void {
	if (!(xterm && view.available.value)) return;
	const cols = xterm.cols || 0,
		rows = xterm.rows || 0;
	if (!(cols > 0 && rows > 0)) return;
	updateSizeIndicator(cols, rows);
	if (!force && cols === lastSentCols && rows === lastSentRows) return;
	lastSentCols = cols;
	lastSentRows = rows;
	sendSocketMessage({ type: "resize", cols, rows });
}

function scheduleFit(forceResize?: boolean): void {
	if (!fitAddon) return;
	const fr = forceResize === true;
	clearScheduledFit();
	fitRaf = requestAnimationFrame(() => {
		fitRaf = 0;
		if (!fitAddon) return;
		try {
			fitAddon.fit();
			sendResizeIfChanged(fr);
		} catch {
			/* transient layout */
		}
	});
}

function kickResizeSettleLoop(): void {
	if (!xterm) return;
	clearResizeSettleTimers();
	for (const d of [0, 50, 160, 380, 800]) {
		resizeSettleTimers.push(
			setTimeout(() => {
				if (xterm) {
					scheduleFit(true);
					sendResizeIfChanged(true);
				}
			}, d),
		);
	}
}

function requestWindowSwitch(windowId: string): boolean {
	if (!(view.persistent.value && windowId)) return false;
	pendingWindowId = windowId;
	view.activeWindowId.value = windowId;
	setStatus(() => t("settings:terminal.switching"));
	return socket?.readyState === WebSocket.OPEN && sendSocketMessage({ type: "switch_window", window: windowId });
}

function handleActiveWindowEvent(payload: TerminalMessage): void {
	const wid = typeof payload?.windowId === "string" ? payload.windowId.trim() : "";
	if (!wid) return;
	view.activeWindowId.value = wid;
	pendingWindowId = null;
	setStatus(() => t("settings:terminal.switched"), "ok");
	startWindowsRefreshLoop();
	kickResizeSettleLoop();
	if (xterm) xterm.focus();
	void refreshTerminalWindows({ preferredWindowId: wid, silent: true });
}

function onWindowTabClick(windowId: string): void {
	if (!(view.persistent.value && windowId) || windowId === view.activeWindowId.value) return;
	if (requestWindowSwitch(windowId)) return;
	view.available.value = false;
	if (xterm) xterm.reset();
	connectTerminalSocket();
}

async function createTerminalWindow(): Promise<void> {
	if (!(view.persistent.value && view.available.value) || view.creatingWindow.value) return;
	view.creatingWindow.value = true;
	setStatus(() => t("settings:terminal.creatingTab"));
	try {
		const p = await askTerminalWindows({
			method: "POST",
			headers: { Accept: "application/json", "Content-Type": "application/json" },
			body: JSON.stringify({}),
		});
		if (shuttingDown || view.target.value) return;
		const cid = p?.window?.id || p?.windowId || null;
		if (Array.isArray(p?.windows)) {
			view.persistent.value = true;
			applyWindowsState(p, cid);
		} else await refreshTerminalWindows({ preferredWindowId: cid, silent: true });
		// Always reconnect for new tab creation rather than using requestWindowSwitch.
		// The existing PTY is attached to the previous window; a fresh connection picks
		// up the correct window. requestWindowSwitch would fail if the new window exited
		// before the switch message arrives (race condition), showing a spurious error.
		if (cid && cid !== view.activeWindowId.value) {
			view.activeWindowId.value = cid;
			pendingWindowId = null;
		}
		setStatus(() => t("settings:terminal.tabCreated"), "ok");
		if (xterm) xterm.reset();
		connectTerminalSocket();
	} catch (e) {
		setStatus(() => withReason(t("common:errors.createTabFailed"), e), "error");
	} finally {
		view.creatingWindow.value = false;
	}
}

function updateSizeIndicator(cols: number, rows: number): void {
	view.size.value = { cols, rows };
}

function registerOscStabilityGuards(): void {
	if (!(xterm?.parser && typeof xterm.parser.registerOscHandler === "function")) return;
	const swallow = () => true;
	for (const code of [4, 10, 11, 12, 104, 110, 111, 112]) {
		const d = xterm.parser.registerOscHandler(code, swallow);
		if (d && typeof d.dispose === "function") oscHandlerDisposables.push(d);
	}
}

function clearOscStabilityGuards(): void {
	for (const d of oscHandlerDisposables) {
		try {
			d.dispose();
		} catch {
			/* ignore */
		}
	}
	oscHandlerDisposables = [];
}

async function ensureXtermModules(): Promise<void> {
	if (TerminalCtorRef && FitAddonCtorRef) return;
	const [xtermMod, fitAddonMod] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
	TerminalCtorRef = (xtermMod as unknown as { Terminal: TerminalCtorType }).Terminal;
	FitAddonCtorRef = (fitAddonMod as unknown as { FitAddon: FitAddonCtorType }).FitAddon;
}

function queueInput(data: string): void {
	if (!view.available.value || typeof data !== "string" || !data.length) return;
	pendingInput += data;
	if (!inputFlushTimer)
		inputFlushTimer = setTimeout(() => {
			inputFlushTimer = null;
			flushInputQueue();
		}, INPUT_FLUSH_MS);
}

function flushInputQueue(): void {
	if (!(view.available.value && pendingInput)) return;
	while (pendingInput.length > 0) {
		const chunk = pendingInput.slice(0, MAX_INPUT_CHUNK);
		if (!sendSocketMessage({ type: "input", data: chunk })) break;
		pendingInput = pendingInput.slice(MAX_INPUT_CHUNK);
	}
	if (pendingInput.length > 0 && !inputFlushTimer)
		inputFlushTimer = setTimeout(() => {
			inputFlushTimer = null;
			flushInputQueue();
		}, INPUT_FLUSH_MS);
}

/** False for the keys that leave the shell, see `view.LEAVE_KEYS`. */
function isForShell(event: KeyboardEvent): boolean {
	if (!(event.key === "Escape" && event.shiftKey)) return true;
	if (event.type === "keydown") document.getElementById(view.TARGET_ID)?.focus();
	return false;
}

async function initXterm(): Promise<void> {
	await ensureXtermModules();
	const { current: terminalEl } = screen;
	if (!terminalEl) return;
	if (!(TerminalCtorRef && FitAddonCtorRef)) throw new Error("xterm failed to load");
	xterm = new TerminalCtorRef({
		convertEol: false,
		disableStdin: false,
		cursorBlink: true,
		scrollback: 4000,
		fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
		fontSize: 12,
		lineHeight: 1.35,
		...terminalColours(),
	});
	registerOscStabilityGuards();
	fitAddon = new FitAddonCtorRef();
	xterm.loadAddon(fitAddon);
	xterm.open(terminalEl);
	xterm.textarea?.setAttribute("aria-describedby", view.LEAVE_HINT_ID);
	xterm.attachCustomKeyEventHandler(isForShell);
	xtermDataDisposable = xterm.onData((d: string) => queueInput(d));
	xtermResizeDisposable = xterm.onResize((sz: { cols: number; rows: number }) => {
		updateSizeIndicator(sz.cols, sz.rows);
		sendResizeIfChanged();
	});
	scheduleFit();
	terminalEl.addEventListener("click", () => {
		if (xterm) xterm.focus();
	});
	if (typeof ResizeObserver !== "undefined") {
		resizeObserver = new ResizeObserver(() => scheduleFit());
		resizeObserver.observe(terminalEl.parentElement || terminalEl);
	}
	if (typeof window !== "undefined") {
		windowResizeListener = () => scheduleFit();
		window.addEventListener("resize", windowResizeListener);
	}
	if (typeof document !== "undefined" && document.fonts?.ready && typeof document.fonts.ready.then === "function")
		document.fonts.ready.then(() => scheduleFit());
	if (typeof document !== "undefined" && document.fonts?.addEventListener) {
		fontsReadyListener = () => scheduleFit();
		document.fonts.addEventListener("loadingdone", fontsReadyListener);
	}
	stopFollowingTheme = followTheme(xterm);
}

function disposeXterm(): void {
	clearObservers();
	clearScheduledFit();
	clearResizeSettleTimers();
	clearOscStabilityGuards();
	if (xtermDataDisposable) {
		xtermDataDisposable.dispose();
		xtermDataDisposable = null;
	}
	if (xtermResizeDisposable) {
		xtermResizeDisposable.dispose();
		xtermResizeDisposable = null;
	}
	if (xterm) {
		xterm.dispose();
		xterm = null;
	}
	fitAddon = null;
	lastSentCols = 0;
	lastSentRows = 0;
	updateSizeIndicator(0, 0);
}

function isNearBottom(): boolean {
	if (!xterm) return false;
	const b = xterm.buffer.active;
	return !b || b.baseY - b.viewportY <= 2;
}

function decodeBase64ToBytes(encoded: string): Uint8Array | null {
	if (!encoded) return null;
	try {
		const bin = atob(encoded);
		const b = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i) & 0xff;
		return b;
	} catch {
		return null;
	}
}

function writeToXterm(chunk: string | Uint8Array, scrollBottom: boolean): void {
	if (!xterm) return;
	if ((typeof chunk === "string" && !chunk.length) || (chunk instanceof Uint8Array && !chunk.length)) {
		if (scrollBottom) xterm.scrollToBottom();
		return;
	}
	xterm.write(chunk, () => {
		if (scrollBottom && xterm) xterm.scrollToBottom();
	});
}

function appendOutputChunk(chunk: string | Uint8Array, forceBottom: boolean): void {
	if (!xterm) return;
	writeToXterm(chunk, forceBottom || isNearBottom());
}

function closeTerminalSocket(): void {
	if (!socket) return;
	const ws = socket;
	socket = null;
	ws.onopen = null;
	ws.onmessage = null;
	ws.onerror = null;
	ws.onclose = null;
	if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
}

function scheduleReconnect(): void {
	if (shuttingDown || reconnectTimer) return;
	reconnectTimer = setTimeout(() => {
		reconnectTimer = null;
		connectTerminalSocket();
	}, RECONNECT_DELAY_MS);
}

function connectionText({ persistenceEnabled, user }: ReadyPayload, container: view.ShellContainer | null): string {
	if (container) return t("settings:terminal.metaContainer", { name: view.containerLabel(container) });
	const who = { user: user || t("settings:terminal.unknownUser") };
	return persistenceEnabled ? t("settings:terminal.metaPersistent", who) : t("settings:terminal.metaEphemeral", who);
}

/** A failure or a wait that dates from the former shell says nothing of the new one. */
function dropStaleStatus(): void {
	const { value: status } = view.status;
	if (status === statusBeforeShell && status.level !== "ok") setStatus(view.SAYS_NOTHING);
}

function applyReadyPayload(payload: ReadyPayload): void {
	const { available, persistenceAvailable, tmuxInstallCommand = "" } = payload;
	// The server speaks of the tmux of the host, which a shell in a container does not use.
	const { value: container } = view.target;
	const onHost = !container;
	const persistent = onHost && payload.persistenceEnabled;
	dropStaleStatus();
	view.available.value = !!available;
	view.persistent.value = persistent;
	const windowId = payload.activeWindowId?.trim();
	if (windowId) view.activeWindowId.value = windowId;
	pendingWindowId = null;
	const missing = available && onHost && !persistent && !persistenceAvailable;
	view.tmuxMissing.value = missing;
	view.installCommand.value = missing ? tmuxInstallCommand : "";
	if (!available) {
		clearWindowsRefreshTimer();
		updateSizeIndicator(0, 0);
		setConnection(() => t("settings:terminal.metaUnavailable"), "error");
		return;
	}
	setConnection(() => connectionText(payload, container), "ok");
	kickResizeSettleLoop();
	updateSizeIndicator(xterm?.cols || 0, xterm?.rows || 0);
	if (persistent) {
		startWindowsRefreshLoop();
		void refreshTerminalWindows({ preferredWindowId: view.activeWindowId.value, silent: true });
	} else clearWindowsRefreshTimer();
	flushInputQueue();
	xterm?.focus();
}

function statusLevel(level: string | undefined): StatusLevel {
	return level === "error" || level === "ok" ? level : "neutral";
}

function handleTerminalMessage(payload: TerminalMessage): void {
	if (!(payload && typeof payload === "object")) return;
	switch (payload.type) {
		case "ready":
			applyReadyPayload(payload as unknown as ReadyPayload);
			break;
		case "active_window":
			handleActiveWindowEvent(payload);
			break;
		case "output":
			if (payload.encoding === "base64") {
				const b = decodeBase64ToBytes(payload.data || "");
				if (b) appendOutputChunk(b, false);
			} else appendOutputChunk(payload.data || "", false);
			break;
		case "status":
			// The page already offers the command that the server writes in its sentence.
			if (view.installCommand.value && payload.text?.includes(view.installCommand.value)) break;
			setStatus(() => payload.text || "", statusLevel(payload.level));
			break;
		case "error":
			setStatus(() => payload.error || t("common:errors.terminalError"), "error");
			break;
		case "pong":
			break;
		default:
			break;
	}
}

function connectTerminalSocket(): void {
	if (typeof WebSocket === "undefined") {
		setConnection(() => t("settings:terminal.noWebsocket"), "error");
		return;
	}
	clearReconnectTimer();
	clearResizeSettleTimers();
	closeTerminalSocket();
	lastSentCols = 0;
	lastSentRows = 0;
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	let wsUrl = `${proto}//${location.host}/api/terminal/ws`;
	const params: string[] = [];
	const tw = pendingWindowId || view.activeWindowId.value;
	if (view.persistent.value && tw) params.push(`window=${encodeURIComponent(tw)}`);
	if (view.target.value) {
		const { name, backend } = view.target.value;
		params.push(`container=${encodeURIComponent(name)}`, `backend=${encodeURIComponent(backend)}`);
	}
	if (params.length > 0) wsUrl += `?${params.join("&")}`;
	socket = new WebSocket(wsUrl);
	statusBeforeShell = view.status.value;
	setConnection(() => t("settings:terminal.connecting"));
	socket.onmessage = (ev: MessageEvent) => {
		let p: TerminalMessage | null = null;
		try {
			p = JSON.parse(ev.data as string);
		} catch {
			return;
		}
		if (p) handleTerminalMessage(p);
	};
	socket.onerror = () => {
		/* onclose handles */
	};
	socket.onclose = () => {
		socket = null;
		view.available.value = false;
		clearWindowsRefreshTimer();
		if (shuttingDown) return;
		setConnection(() => t("settings:terminal.reconnecting"), "error");
		scheduleReconnect();
	};
}

function sendControl(action: string): void {
	if (view.available.value) sendSocketMessage({ type: "control", action });
}

function runInstall(): void {
	const { value: command } = view.installCommand;
	if (!(view.available.value && command)) return;
	if (!sendSocketMessage({ type: "input", data: `${command}\n` })) {
		setStatus(() => t("settings:terminal.queueFailed"), "error");
		return;
	}
	setStatus(() => t("settings:terminal.queued", { command }), "ok");
	xterm?.focus();
}

function changeTarget(container: view.ShellContainer | null): void {
	view.target.value = container;
	// Nothing of the former shell can be used until the next one is ready.
	view.available.value = false;
	view.persistent.value = false;
	clearWindowsRefreshTimer();
	setStatus(view.SAYS_NOTHING);
	connectTerminalSocket();
}

async function listContainers(): Promise<void> {
	try {
		const response = await fetch("/api/sandbox/containers");
		const { containers = [] }: { containers?: (view.ShellContainer & { state: string })[] } = await response.json();
		view.containers.value = containers.filter(({ state }) => state === "running");
	} catch {
		/* The host is always there. */
	}
}

export async function initTerminal(container: HTMLElement): Promise<void> {
	_container = container;
	shuttingDown = false;
	pendingWindowId = null;
	view.resetView();
	setConnection(() => t("settings:terminal.connecting"));
	const actions: view.TerminalActions = {
		sendControl,
		changeTarget,
		openWindow: onWindowTabClick,
		createWindow: () => void createTerminalWindow(),
		runInstall,
	};
	render(<view.TerminalView actions={actions} screen={screen} />, container);
	void listContainers();

	try {
		await initXterm();
		await refreshTerminalWindows({ silent: true });
		if (_container === container) connectTerminalSocket();
	} catch (err) {
		setConnection(() => withReason(t("common:errors.terminalInitFailed"), err), "error");
	}
}

export function teardownTerminal(): void {
	shuttingDown = true;
	clearReconnectTimer();
	clearResizeSettleTimers();
	closeTerminalSocket();
	clearInputQueue();
	clearWindowsRefreshTimer();
	disposeXterm();
	if (_container) render(null, _container);
	_container = null;
	pendingWindowId = null;
	view.resetView();
}
