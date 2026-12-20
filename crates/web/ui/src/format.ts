// Dates, numbers, sizes and lists in the language chosen in the app, which may not be
// the browser's. Every function gives "" for a value that is missing or invalid.

import { locale } from "./i18n";

type When = Date | number | string | null | undefined;

const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>();

/** Intl formatters are slow to build, and lists ask for the same one on each row. */
function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>(
	kind: string,
	options: object,
	build: (language: string) => T,
	language = locale.value,
): T {
	const key = `${language} ${kind} ${JSON.stringify(options)}`;
	const known = formatters.get(key) as T | undefined;
	if (known) return known;
	const made = build(language);
	formatters.set(key, made);
	return made;
}

function numbers(options: Intl.NumberFormatOptions): Intl.NumberFormat {
	return cached("number", options, (language) => new Intl.NumberFormat(language, options));
}

function toDate(when: When): Date | null {
	if (when === null || when === undefined || when === "") return null;
	const date = when instanceof Date ? when : new Date(when);
	return Number.isNaN(date.getTime()) ? null : date;
}

const regions = new Map<string, string>();

/** "en-GB" for a browser in British English, whose dates and clock are not those of "en". The chosen language stays. */
function languageWithRegion(): string {
	const key = `${locale.value} ${navigator.languages}`;
	const known = regions.get(key);
	if (known) return known;
	const { language, script } = new Intl.Locale(locale.value).maximize();
	const isSame = (tag: string): boolean => {
		try {
			const theirs = new Intl.Locale(tag).maximize();
			return theirs.language === language && theirs.script === script;
		} catch {
			// Some browsers give a tag of the system that is not one of the web: "en-US@posix".
			return false;
		}
	};
	const found = navigator.languages.find(isSame) ?? locale.value;
	regions.set(key, found);
	return found;
}

function formatWhen(when: When, options: Intl.DateTimeFormatOptions, language = languageWithRegion()): string {
	const date = toDate(when);
	if (!date) return "";
	return cached("date", options, (tag) => new Intl.DateTimeFormat(tag, options), language).format(date);
}

/** "Dec 18, 2026", "18 déc. 2026" */
export function formatDate(when: When, options: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
	return formatWhen(when, options);
}

/** "10:20 PM", "22:20" */
export function formatTime(when: When): string {
	return formatWhen(when, { hour: "2-digit", minute: "2-digit" });
}

export function formatDateTime(when: When): string {
	return formatWhen(when, { dateStyle: "medium", timeStyle: "short" });
}

/** "December 18, 2026 at 10:14 PM GMT+1", for who may read it in another time zone. */
export function formatFullDateTime(when: When): string {
	return formatWhen(when, {
		year: "numeric",
		month: "long",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		timeZoneName: "short",
	});
}

/** "22:14:51.391", on 24 hours in every language so that lines of a log stay aligned. */
export function formatLogTime(when: When): string {
	const options = { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 } as const;
	// Without the region: Canadian French writes "22 h 14 min 51,391 s".
	return formatWhen(when, { ...options, hourCycle: "h23" }, locale.value);
}

function relative(): Intl.RelativeTimeFormat {
	const options = { numeric: "auto" } as const;
	return cached("relative", options, (language) => new Intl.RelativeTimeFormat(language, options));
}

const RELATIVE_STEPS: [unit: Intl.RelativeTimeFormatUnit, seconds: number][] = [
	["year", 31_557_600],
	["month", 2_629_800],
	["week", 604_800],
	["day", 86_400],
	["hour", 3600],
	["minute", 60],
	["second", 1],
];

/** "yesterday" for -1, "tomorrow" for 1 */
export function formatDay(daysFromToday: number): string {
	return relative().format(daysFromToday, "day");
}

/** "5 minutes ago", "in 2 hours" */
export function formatRelative(when: When, now: number = Date.now()): string {
	const date = toDate(when);
	if (!date) return "";
	const seconds = Math.round((date.getTime() - now) / 1000);
	const [unit, size] = RELATIVE_STEPS.find(([, length]) => Math.abs(seconds) >= length) ?? ["second", 1];
	return relative().format(Math.round(seconds / size), unit);
}

/** "12,345.6", "12 345,6" */
export function formatNumber(value: number | null | undefined, maximumFractionDigits = 1): string {
	if (!Number.isFinite(value)) return "";
	return numbers({ maximumFractionDigits }).format(value as number);
}

/** For counts where about right is enough, such as tokens: "12.3K", "12,3 k" */
export function formatCompact(value: number | null | undefined, maximumFractionDigits = 1): string {
	if (!Number.isFinite(value)) return "";
	return numbers({ notation: "compact", maximumFractionDigits }).format(value as number);
}

/** From here a number has too many figures for an axis. */
const COMPACT_TICKS_FROM = 10_000;

/** The marks of an axis, exact and in one notation, or two of them could read the same: "1M", "1.001M", "1.002M" */
export function formatTicks(ticks: ReadonlyArray<number>): string[] {
	const write = ticks.some((tick) => Math.abs(tick) >= COMPACT_TICKS_FROM) ? formatCompact : formatNumber;
	return ticks.map((tick) => write(tick, 6));
}

/** `share` is between 0 and 1. */
export function formatPercent(share: number | null | undefined, maximumFractionDigits = 0): string {
	if (!Number.isFinite(share)) return "";
	return numbers({ style: "percent", maximumFractionDigits }).format(share as number);
}

/** Four decimals under one cent, or a cheap call would read as free. */
export function formatCurrency(amount: number | null | undefined, currency: string): string {
	if (!Number.isFinite(amount)) return "";
	const digits = Math.abs(amount as number) > 0 && Math.abs(amount as number) < 0.01 ? 4 : 2;
	return numbers({
		style: "currency",
		currency,
		currencyDisplay: "narrowSymbol",
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(amount as number);
}

/** Some languages already write a space, of any width, before a unit. */
function spacedUnit(text: string): string {
	return text.replace(/(\d)\s*(\D+)$/, "$1\u00a0$2");
}

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];

/** "366 MB", "366 Mo". A kilobyte is 1,024 bytes, as in the system's own figures. */
export function formatBytes(bytes: number | null | undefined): string {
	if (!Number.isFinite(bytes)) return "";
	let value = bytes as number;
	let unit = 0;
	while (Math.abs(value) >= 1024 && unit < BYTE_UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	const text = numbers({
		style: "unit",
		unit: BYTE_UNITS[unit],
		unitDisplay: "narrow",
		maximumFractionDigits: unit === 0 || Math.abs(value) >= 100 ? 0 : 1,
	}).format(value);
	// The short form keeps the space, but writes "512 byte" in English.
	return spacedUnit(text);
}

/** The units of a duration, and the number of seconds from which each one is used. */
const DURATION_STEPS = [
	{ unit: "day", seconds: 86_400, from: 2 * 86_400 },
	{ unit: "hour", seconds: 3600, from: 3600 },
	{ unit: "minute", seconds: 60, from: 60 },
	{ unit: "second", seconds: 1, from: 0 },
];

/** "420ms", "1.4s", "12s", "3m 5s", "2h 10m", and from two days "3d 4h"; "3 min 5 s" in French, which wants the spaces */
export function formatDuration(milliseconds: number | null | undefined): string {
	if (!Number.isFinite(milliseconds)) return "";
	const part = (value: number, unit: string, maximumFractionDigits = 0): string => {
		const text = numbers({ style: "unit", unit, unitDisplay: "narrow", maximumFractionDigits }).format(value);
		return locale.value === "fr" ? spacedUnit(text) : text;
	};
	const seconds = Math.max(0, milliseconds as number) / 1000;
	if (seconds < 1) return part(Math.round(seconds * 1000), "millisecond");
	if (seconds < 9.95) return part(seconds, "second", 1);
	const whole = Math.round(seconds);
	const index = DURATION_STEPS.findIndex(({ from }) => whole >= from);
	const [step, next] = DURATION_STEPS.slice(index, index + 2);
	const first = part(Math.floor(whole / step.seconds), step.unit);
	const left = next ? Math.floor((whole % step.seconds) / next.seconds) : 0;
	return left ? `${first} ${part(left, next.unit)}` : first;
}

/** "a.ts, b.ts", and "a.ts、b.ts" in Chinese. Without an "and", so that a sentence may go on after it. */
export function formatList(names: string[]): string {
	return names.join(locale.value.startsWith("zh") ? "、" : ", ");
}

/** "Ran 4 commands, read a file": parts of a sentence, which Chinese separates with another sign than names. */
export function joinClauses(clauses: string[]): string {
	return clauses.join(locale.value.startsWith("zh") ? "，" : ", ");
}
