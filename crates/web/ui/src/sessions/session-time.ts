// ── When a session was last used ────────────────────────────

import { formatDate, formatDay, formatTime } from "../format";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function startOfLocalDay(date: Date): number {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** 1 from any time of a day to any time of the next one. */
export function localDaysBetween(from: Date, to: Date): number {
	return Math.round((startOfLocalDay(to) - startOfLocalDay(from)) / MILLISECONDS_PER_DAY);
}

export function millisecondsUntilNextLocalDay(nowMs: number): number {
	const now = new Date(nowMs);
	const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	return Math.max(0, nextDay.getTime() - nowMs);
}

/** "14:59" today, then "yesterday", "Monday", "Dec 18", and the year when it is another one. */
export function formatSessionTimestamp(epochMs: number, nowMs = Date.now()): string {
	const date = new Date(epochMs);
	const now = new Date(nowMs);
	if (!(Number.isFinite(date.getTime()) && Number.isFinite(now.getTime()))) return "";

	const daysAgo = localDaysBetween(date, now);
	if (daysAgo === 0) return formatTime(date);
	if (daysAgo === 1) return formatDay(-1);
	if (daysAgo > 1 && daysAgo < 7) return formatDate(date, { weekday: "long" });
	return formatDate(date, {
		month: "short",
		day: "numeric",
		...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	});
}
