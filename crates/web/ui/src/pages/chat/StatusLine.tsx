// ── Status line under the composer ──────────────────────────
//
// Shows the rows printed by `[status_line] command` (docs/src/status-line.md).
// The server runs the command; this refreshes it after replies, session,
// mode and model changes, and on the configured interval.

import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type AnsiSegment, type AnsiStyle, parseAnsi } from "../../ansi";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";
import * as S from "../../state";
import { activeSessionKey } from "../../stores/session-store";
import { WsEventName } from "../../types/ws-events";

interface StatusLinePayload {
	enabled?: boolean;
	sessionKey?: string;
	rows?: string[];
	padding?: number;
	refreshIntervalSecs?: number | null;
}

const DEBOUNCE_MS = 300;
/** Approximate width of one monospace character at the status line's font size. */
const CHAR_WIDTH_PX = 7;

// Colours come from the command's output, so they cannot be Tailwind classes.
function segmentStyle(style: AnsiStyle): Record<string, string> {
	const css: Record<string, string> = {};
	const color = style.inverse ? style.background : style.color;
	const background = style.inverse ? (style.color ?? "var(--ink)") : style.background;
	if (color) css.color = color;
	if (background) css.backgroundColor = background;
	return css;
}

function segmentClass(style: AnsiStyle): string {
	return [
		style.bold ? "font-semibold" : "",
		style.dim ? "opacity-60" : "",
		style.italic ? "italic" : "",
		style.underline ? "underline" : "",
		style.strike ? "line-through" : "",
	]
		.filter(Boolean)
		.join(" ");
}

export function Segment({ segment }: { segment: AnsiSegment }) {
	const className = segmentClass(segment.style) || undefined;
	const style = segmentStyle(segment.style);
	if (segment.href) {
		return (
			<a href={segment.href} target="_blank" rel="noopener noreferrer" className={className} style={style}>
				{segment.text}
			</a>
		);
	}
	return (
		<span className={className} style={style}>
			{segment.text}
		</span>
	);
}

export function StatusLine() {
	const sessionKey = activeSessionKey.value;
	const [payload, setPayload] = useState<StatusLinePayload | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const requestSeq = useRef(0);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		const run = () => {
			const seq = ++requestSeq.current;
			const width = rootRef.current?.parentElement?.clientWidth ?? 0;
			const columns = width > 0 ? Math.floor(width / CHAR_WIDTH_PX) : undefined;
			sendRpc<StatusLinePayload>("status_line.render", { sessionKey, columns }).then((res) => {
				if (seq !== requestSeq.current || !res?.ok) return;
				setPayload(res.payload ?? null);
			});
		};
		const schedule = () => {
			if (timer.current) clearTimeout(timer.current);
			timer.current = setTimeout(run, DEBOUNCE_MS);
		};
		run();
		const offChat = onEvent(WsEventName.Chat, (event) => {
			if (event.sessionKey === sessionKey && event.state === "final") schedule();
		});
		const offSession = onEvent("session", (event: unknown) => {
			const key = (event as { sessionKey?: string } | null)?.sessionKey;
			if (!key || key === sessionKey) schedule();
		});
		return () => {
			offChat();
			offSession();
			if (timer.current) clearTimeout(timer.current);
			requestSeq.current++;
		};
	}, [sessionKey]);

	const interval = payload?.enabled ? payload.refreshIntervalSecs : null;
	useEffect(() => {
		if (!interval || interval < 1) return;
		const id = setInterval(() => {
			sendRpc<StatusLinePayload>("status_line.render", { sessionKey }).then((res) => {
				if (res?.ok && res.payload?.sessionKey === sessionKey) setPayload(res.payload);
			});
		}, interval * 1000);
		return () => clearInterval(id);
	}, [interval, sessionKey]);

	const rows = payload?.enabled && payload.sessionKey === sessionKey ? (payload.rows ?? []) : [];
	if (rows.length === 0) return <div ref={rootRef} className="hidden" />;
	const padding = Math.max(0, payload?.padding ?? 0);
	return (
		<div
			ref={rootRef}
			className="status-line mx-auto w-full max-w-(--thread-width) font-code text-xs text-ink-muted whitespace-pre overflow-x-auto px-3 pb-1"
			data-testid="status-line"
			aria-live="polite"
		>
			{rows.map((row, index) => (
				<div key={index}>
					{" ".repeat(padding)}
					{parseAnsi(row).map((segment, segIndex) => (
						<Segment key={segIndex} segment={segment} />
					))}
				</div>
			))}
		</div>
	);
}

export function mountStatusLine(): void {
	const composer = S.$("chatComposer");
	if (!composer || S.$("statusLineMount")) return;
	const mount = document.createElement("div");
	mount.id = "statusLineMount";
	composer.after(mount);
	render(<StatusLine />, mount);
}
