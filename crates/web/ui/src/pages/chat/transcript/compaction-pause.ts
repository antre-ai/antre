import { t } from "../../../i18n";

/** Mirrors `CompactionPause` of the server. */
export type CompactionPause = "refilling" | "no_room" | "failing";

const TEXTS: Record<CompactionPause, string> = {
	refilling: "chat:context.compactPausedRefilling",
	no_room: "chat:context.compactPausedNoRoom",
	failing: "chat:context.compactPausedFailing",
};

/** Why automatic compaction stopped and what to do, as Markdown; `fallback` for a reason this page does not know. */
export function compactionPauseText(pause: unknown, fallback: unknown): string {
	const key = typeof pause === "string" && pause in TEXTS ? TEXTS[pause as CompactionPause] : undefined;
	if (key) return t(key);
	return typeof fallback === "string" ? fallback : "";
}
