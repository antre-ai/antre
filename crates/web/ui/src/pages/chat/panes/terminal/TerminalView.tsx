// ── One terminal tab: xterm.js over the session terminal socket ─

import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { PathText } from "../../../../components/ui/PathText";
import { useTranslation } from "../../../../i18n";
import { followTheme, terminalColours } from "../../../../terminal-theme";
import { copyToClipboard } from "../../../../ui";
import { fenced, insertIntoComposer, wsUrl } from "../composer";

interface TerminalViewProps {
	sessionKey: string;
	tabId: string;
	/** The name the agent knows it by. */
	title: string;
	/** The name on its tab. */
	name: string;
	cwd: string | null;
	canWrite: boolean;
	visible: boolean;
	onExit: () => void;
}

const SEND_LINES = 80;

function decode(data: string): Uint8Array {
	const binary = atob(data);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

/** The last lines of the buffer as plain text. */
function recentText(term: Terminal, lines: number): string {
	const buffer = term.buffer.active;
	const end = buffer.baseY + buffer.cursorY + 1;
	const out: string[] = [];
	for (let row = Math.max(0, end - lines); row < end; row++) {
		out.push(buffer.getLine(row)?.translateToString(true) ?? "");
	}
	return out.join("\n").replace(/\n+$/, "");
}

export function TerminalView({ sessionKey, tabId, title, name, cwd, canWrite, visible, onExit }: TerminalViewProps) {
	const { t } = useTranslation("panes");
	const hostRef = useRef<HTMLElement>(null);
	const termRef = useRef<Terminal | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const socketRef = useRef<WebSocket | null>(null);
	const onExitRef = useRef(onExit);
	onExitRef.current = onExit;

	useEffect(() => {
		let disposed = false;
		let observer: ResizeObserver | null = null;
		let stopFollowing: (() => void) | undefined;
		const sendResize = () => {
			const term = termRef.current;
			const socket = socketRef.current;
			if (!(term && socket && socket.readyState === WebSocket.OPEN && canWrite)) return;
			socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
		};
		void Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]).then(([xtermModule, fitModule]) => {
			if (disposed || !hostRef.current) return;
			const term = new xtermModule.Terminal({
				cursorBlink: true,
				disableStdin: !canWrite,
				scrollback: 4000,
				fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
				fontSize: 12,
				lineHeight: 1.3,
				...terminalColours(),
			});
			const fit = new fitModule.FitAddon();
			term.loadAddon(fit);
			term.open(hostRef.current);
			stopFollowing = followTheme(term);
			termRef.current = term;
			fitRef.current = fit;
			fit.fit();
			term.onData((data) => {
				const socket = socketRef.current;
				if (canWrite && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input", data }));
			});
			term.onResize(sendResize);
			observer = new ResizeObserver(() => {
				if (hostRef.current?.offsetParent) fit.fit();
			});
			observer.observe(hostRef.current);

			const socket = new WebSocket(wsUrl("/api/terminal/session/ws", { session: sessionKey, tab: tabId }));
			socketRef.current = socket;
			socket.onopen = sendResize;
			socket.onmessage = (event) => {
				const message = JSON.parse(String(event.data)) as { type: string; data?: string };
				if (message.type === "output" && message.data) term.write(decode(message.data));
				else if (message.type === "exited") {
					term.write(`\r\n\x1b[2m${t("terminalExited")}\x1b[0m\r\n`);
					onExitRef.current();
				}
			};
		});
		return () => {
			disposed = true;
			observer?.disconnect();
			stopFollowing?.();
			socketRef.current?.close();
			socketRef.current = null;
			termRef.current?.dispose();
			termRef.current = null;
		};
	}, [sessionKey, tabId, canWrite, t]);

	useLayoutEffect(() => {
		if (!visible) return;
		// An arrow or the Delete key of a tab has brought it to the front: the next one must not be typed in the shell.
		const tab = document.activeElement?.closest('[role="tab"]:focus-visible');
		const isOnItsTab = !!tab && !!hostRef.current?.closest(`[aria-labelledby="${tab.id}"]`);
		requestAnimationFrame(() => {
			fitRef.current?.fit();
			if (!isOnItsTab) termRef.current?.focus();
		});
	}, [visible]);

	const menu = (): MenuSpec | null => {
		const term = termRef.current;
		if (!term) return null;
		const selection = term.getSelection();
		return {
			label: name,
			items: [
				{
					id: "send",
					label: t("sendOutputToChat"),
					icon: "chat",
					onSelect: () =>
						insertIntoComposer(
							`${t("terminalOutputIntro", { title })}\n${fenced(selection || recentText(term, SEND_LINES))}`,
						),
				},
				{
					id: "copy",
					label: t("copy"),
					icon: "copy",
					disabled: !selection,
					onSelect: () => void copyToClipboard(selection, t("copied"), t("copyFailed")),
				},
				{ id: "clear", label: t("clearTerminal"), separatorBefore: true, onSelect: () => term.clear() },
			],
		};
	};

	return (
		<>
			<div className="side-pane__path">
				{cwd ? <PathText path={cwd} /> : null}
				<MenuButton className="ml-auto" getMenu={menu} label={t("terminalActions")} />
			</div>
			<section
				ref={hostRef}
				className="side-terminal"
				data-testid="session-terminal"
				aria-label={name}
				{...contextMenuTrigger(menu)}
			/>
		</>
	);
}
