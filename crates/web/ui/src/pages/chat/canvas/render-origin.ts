// ── Which render origin previews use ────────────────────────
//
// Previews are always served on the app port under /_render/. When the server
// also runs a separate render origin, previews move there if this page can
// reach it (port open, certificate accepted). See docs/src/canvas.md.

import { sendRpc } from "../../../helpers";

const PROBE_TIMEOUT_MS = 3000;

let probe: Promise<boolean> | null = null;

async function probeSeparateOrigin(): Promise<boolean> {
	const res = await sendRpc<{ origin?: string | null }>("canvas.config", { host: location.host });
	const origin = res.ok ? res.payload?.origin : null;
	if (!origin) return false;
	try {
		const response = await fetch(`${origin}/healthz`, {
			cache: "no-store",
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		return response.ok;
	} catch {
		return false;
	}
}

/** Whether links should point to the separate render origin (checked once per page load). */
export function separateOriginReachable(): Promise<boolean> {
	probe ??= probeSeparateOrigin();
	return probe;
}

/** A link made absolute: links on the app port are paths. */
export function absoluteUrl(url: string): string {
	return new URL(url, location.origin).href;
}
