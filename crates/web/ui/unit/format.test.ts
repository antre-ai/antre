import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import "./browser-globals";
import * as format from "../src/format";
import { locale } from "../src/i18n";

/** Intl uses several kinds of no-break space. */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, " ");

afterEach(() => {
	locale.value = "en";
});

describe("format", () => {
	const evening = new Date(2026, 11, 18, 22, 14, 51, 391);

	test("writes dates in the language of the app", () => {
		locale.value = "en";
		assert.equal(format.formatDate(evening), "Dec 18, 2026");
		assert.equal(plain(format.formatTime(evening)), "10:14 PM");
		locale.value = "fr";
		assert.equal(format.formatDate(evening), "18 déc. 2026");
		assert.equal(format.formatTime(evening), "22:14");
		assert.match(format.formatDateTime(evening), /^18 déc. 2026.*22:14$/);
	});
	test("keeps log times on 24 hours", () => {
		for (const [language, time] of [
			["en", "22:14:51.391"],
			["fr", "22:14:51,391"],
		]) {
			locale.value = language;
			assert.equal(format.formatLogTime(evening), time);
		}
	});
	test("takes the dates and the clock of the region of the browser, in the language of the app", (context) => {
		const inBrowser = (languages: string[], language: string, part: "formatDate" | "formatTime" | "formatLogTime") => {
			context.mock.getter(navigator, "languages", () => languages);
			locale.value = language;
			return plain(format[part](evening));
		};
		assert.equal(inBrowser(["en-GB"], "en", "formatDate"), "18 Dec 2026");
		assert.equal(inBrowser(["en-GB"], "en", "formatTime"), "22:14");
		assert.equal(inBrowser(["en-US"], "en", "formatTime"), "10:14 PM");
		assert.equal(inBrowser(["en-GB", "fr-CA"], "fr", "formatTime"), "22 h 14");
		assert.equal(inBrowser(["fr-CA"], "fr", "formatLogTime"), "22:14:51,391");
		assert.equal(inBrowser(["en-GB@posix"], "en", "formatTime"), "10:14 PM");
		// Another language, or another script, says nothing of the one that was chosen.
		assert.equal(inBrowser(["de-DE"], "en", "formatTime"), "10:14 PM");
		assert.equal(inBrowser(["zh-TW"], "zh", "formatTime"), "22:14");
	});
	test("says how long ago, in the largest unit that fits", () => {
		const now = evening.getTime();
		assert.equal(format.formatRelative(now - 5 * 60_000, now), "5 minutes ago");
		assert.equal(format.formatRelative(now + 24 * 3_600_000, now), "tomorrow");
		assert.equal(format.formatRelative(now, now), "now");
		locale.value = "fr";
		assert.equal(format.formatRelative(now - 24 * 3_600_000, now), "hier");
	});
	test("writes numbers, money and sizes", () => {
		assert.equal(format.formatNumber(12_345.67), "12,345.7");
		assert.equal(format.formatCompact(12_000), "12K");
		assert.equal(format.formatCompact(128_400), "128.4K");
		assert.equal(format.formatPercent(0.425), "43%");
		assert.equal(format.formatCurrency(0.43, "USD"), "$0.43");
		assert.equal(format.formatCurrency(0.0042, "USD"), "$0.0042");
		assert.equal(plain(format.formatBytes(512)), "512 B");
		assert.equal(plain(format.formatBytes(1536)), "1.5 kB");
		assert.equal(plain(format.formatBytes(366 * 1024 * 1024)), "366 MB");
		locale.value = "fr";
		assert.equal(plain(format.formatNumber(12_345.67)), "12 345,7");
		assert.equal(plain(format.formatCompact(12_300)), "12,3 k");
		assert.equal(plain(format.formatCurrency(0.43, "USD")), "0,43 $");
		assert.equal(plain(format.formatBytes(366 * 1024 * 1024)), "366 Mo");
	});
	test("puts one no-break space before the unit of a size, in every language", () => {
		for (const language of ["en", "fr", "zh", "zh-TW"]) {
			locale.value = language;
			for (const bytes of [512, 1536, 366 * 1024 * 1024]) assert.match(format.formatBytes(bytes), /^[\d.,]+\u00a0\S+$/);
		}
	});
	test("writes lists with the signs of the language", () => {
		const names = ["a.ts", "b.ts", "c.ts"];
		assert.equal(format.formatList(names), "a.ts, b.ts, c.ts");
		assert.equal(format.joinClauses(names), "a.ts, b.ts, c.ts");
		locale.value = "zh";
		assert.equal(format.formatList(names), "a.ts、b.ts、c.ts");
		assert.equal(format.joinClauses(names), "a.ts，b.ts，c.ts");
	});
	test("never gives two marks of an axis the same text, nor a rounded one", () => {
		const marks = (...ticks: number[]): string[] => format.formatTicks(ticks).map(plain);
		assert.deepEqual(marks(1_000_000, 1_001_000, 1_002_000), ["1M", "1.001M", "1.002M"]);
		assert.deepEqual(marks(0, 5000, 10_000), ["0", "5K", "10K"]);
		assert.deepEqual(marks(0, 1500, 3000), ["0", "1,500", "3,000"]);
		assert.deepEqual(marks(524, 524.05, 524.1), ["524", "524.05", "524.1"]);
		assert.deepEqual(marks(0.1 + 0.2, 0.4), ["0.3", "0.4"]);
		locale.value = "fr";
		assert.deepEqual(marks(1_000_000, 1_002_500), ["1 M", "1,0025 M"]);
	});
	test("writes durations with two units at most", () => {
		assert.equal(format.formatDuration(420), "420ms");
		assert.equal(format.formatDuration(1400), "1.4s");
		assert.equal(format.formatDuration(12_000), "12s");
		assert.equal(format.formatDuration(59_700), "1m");
		assert.equal(format.formatDuration(185_000), "3m 5s");
		assert.equal(format.formatDuration(7_830_000), "2h 10m");
		assert.equal(format.formatDuration(86_400_000), "24h");
		assert.equal(format.formatDuration(3 * 86_400_000 + 4 * 3_600_000), "3d 4h");
		locale.value = "fr";
		assert.equal(format.formatDuration(600_000), "10\u00a0min");
		assert.equal(format.formatDuration(1400), "1,4\u00a0s");
		assert.equal(format.formatDuration(185_000), "3\u00a0min 5\u00a0s");
	});
	test("gives nothing for a value that is missing or invalid", () => {
		for (const value of [null, undefined, "", "not a date"]) assert.equal(format.formatDateTime(value), "");
		for (const value of [null, undefined, Number.NaN]) {
			assert.equal(format.formatNumber(value), "");
			assert.equal(format.formatBytes(value), "");
			assert.equal(format.formatDuration(value), "");
		}
	});
});
