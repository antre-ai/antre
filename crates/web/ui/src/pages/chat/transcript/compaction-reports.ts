// ── What a compaction did ───────────────────────────────────
//
// The server tells it once, when the compaction ends: the history only keeps
// the summary. Without this the divider loses its facts as soon as the thread
// is drawn again.

import type { CompactPayload } from "../../../types/ws-events";

const reports = new Map<string, CompactPayload>();

const reportKey = (sessionKey: string, historyIndex: number): string => `${historyIndex} ${sessionKey}`;

export function keepCompactionReport(sessionKey: string, historyIndex: number, report: CompactPayload): void {
	reports.set(reportKey(sessionKey, historyIndex), report);
}

export function compactionReport(sessionKey: string, historyIndex: number): CompactPayload | undefined {
	return reports.get(reportKey(sessionKey, historyIndex));
}
