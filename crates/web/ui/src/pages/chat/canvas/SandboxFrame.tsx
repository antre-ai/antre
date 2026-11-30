// ── Isolated iframe host ────────────────────────────────────
//
// The one way the web UI shows untrusted HTML (designs, MCP Apps, reply
// artifacts): a page from the render routes (on the app port or the separate
// render origin), framed with `sandbox="allow-scripts"` and nothing else, so
// it runs in an opaque origin with no cookies, storage or access to this
// page. See docs/src/canvas.md (including the WebKit frame-rate note).

import type { CSSProperties } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/**
 * Never add allow-same-origin: with a script it could remove its own sandbox.
 * WebKit caps this frame at 30 fps until the user touches it; a real origin of
 * its own is capped the same (apps/tauri/README.md, Benchmarks).
 */
export const FRAME_SANDBOX = "allow-scripts";

/** Set by the desktop shell when it serves the render origin under its own scheme. */
interface ShellInfo {
	renderScheme?: string;
}

declare global {
	interface Window {
		__ANTRE_SHELL__?: ShellInfo;
	}
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The URL to frame: in the desktop shell, a plain-HTTP loopback link to the
 * separate render origin is rewritten to the shell's scheme
 * (`antre-render://<port>/...`), which the shell proxies to that port. Links
 * on the app port and HTTPS links are kept as they are.
 */
export function frameUrl(url: string): string {
	const scheme = window.__ANTRE_SHELL__?.renderScheme;
	if (!scheme) return url;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return url;
	}
	if (parsed.origin === location.origin) return url;
	if (!(parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname) && parsed.port)) return url;
	return `${scheme}://${parsed.port}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

interface SandboxFrameProps {
	src: string;
	title: string;
	className?: string;
	/** Dynamic size only (viewport width, reported height). */
	style?: CSSProperties;
	/** Messages whose `source` is this frame; parse them with the right protocol. */
	onMessage?: (event: MessageEvent) => void;
	onFrame?: (frame: HTMLIFrameElement | null) => void;
	onLoad?: () => void;
	lazy?: boolean;
	testId?: string;
}

export function SandboxFrame({
	src,
	title,
	className,
	style,
	onMessage,
	onFrame,
	onLoad,
	lazy = false,
	testId,
}: SandboxFrameProps) {
	const frameRef = useRef<HTMLIFrameElement>(null);
	const handlerRef = useRef(onMessage);
	handlerRef.current = onMessage;

	// Layout effects: a fast frame can post its first message (MCP Apps send
	// `ui/initialize` on load) before a passive effect would have run.
	useLayoutEffect(() => {
		onFrame?.(frameRef.current);
		return () => onFrame?.(null);
	}, [onFrame]);

	useLayoutEffect(() => {
		const listener = (event: MessageEvent) => {
			const frame = frameRef.current;
			if (!frame || event.source !== frame.contentWindow) return;
			handlerRef.current?.(event);
		};
		window.addEventListener("message", listener);
		return () => window.removeEventListener("message", listener);
	}, []);

	return (
		<iframe
			ref={frameRef}
			src={frameUrl(src)}
			title={title}
			sandbox={FRAME_SANDBOX}
			referrerpolicy="no-referrer"
			allow=""
			loading={lazy ? "lazy" : "eager"}
			className={className}
			style={style}
			onLoad={onLoad}
			data-testid={testId}
		/>
	);
}
