// Writes the <time> elements of the page: how long ago when it is recent, the
// date when it is not, and the exact date in the tooltip.

import { formatDate, formatDateTime, formatRelative } from "./format";
import { t } from "./i18n";

const JUST_NOW_MS = 30_000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** The database writes "2026-12-19 02:35:11", in UTC: JavaScript would read it as a local time. */
const WITHOUT_ZONE = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)$/;

function readTime(el: Element): Date | null {
	const epochMs = el.getAttribute("data-epoch-ms");
	const when = epochMs
		? new Date(Number(epochMs))
		: new Date((el.getAttribute("datetime") ?? "").replace(WITHOUT_ZONE, "$1T$2Z"));
	return Number.isNaN(when.getTime()) ? null : when;
}

function shortText(when: Date, format: string | null): string {
	if (format === "year-month") return formatDate(when, { month: "short", year: "numeric" });
	const age = Date.now() - when.getTime();
	if (age < 0 || age >= SEVEN_DAYS_MS) return formatDateTime(when);
	return age < JUST_NOW_MS ? t("common:time.justNow") : formatRelative(when);
}

function hydrateTimeElements(): void {
	const els = document.querySelectorAll<HTMLElement>(
		"time[datetime]:not([data-hydrated]), time[data-epoch-ms]:not([data-hydrated])",
	);
	for (const el of els) {
		const when = readTime(el);
		if (!when) continue;
		el.textContent = shortText(when, el.getAttribute("data-format"));
		const exact = formatDateTime(when);
		el.setAttribute("data-tip", exact);
		el.setAttribute("aria-description", exact);
		el.setAttribute("data-hydrated", "1");
	}
}

// Re-hydrate when Preact re-renders (new <time> elements appear)
const observer = new MutationObserver(hydrateTimeElements);
observer.observe(document.body, { childList: true, subtree: true });

// Initial pass
hydrateTimeElements();

// Periodic refresh for relative times
setInterval(() => {
	// Clear hydrated marks so they get re-formatted
	for (const el of document.querySelectorAll("time[data-hydrated]")) {
		el.removeAttribute("data-hydrated");
	}
	hydrateTimeElements();
}, 60000);
