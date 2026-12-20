import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import "./browser-globals";
import { init, locale } from "../src/i18n";

process.env.TZ = "Asia/Tokyo";

/** The part of a <time> element that the source reads and writes. */
class TimeElement {
	textContent = "";
	constructor(private readonly attributes: Record<string, string>) {}
	getAttribute(name: string): string | null {
		return this.attributes[name] ?? null;
	}
	setAttribute(name: string, value: string): void {
		this.attributes[name] = value;
	}
}

let onPage: TimeElement[] = [];
let redraw = (): void => {};
Object.assign(globalThis, {
	document: { body: {}, querySelectorAll: () => onPage },
	MutationObserver: class {
		constructor(callback: () => void) {
			redraw = callback;
		}
		observe(): void {}
	},
	setInterval: () => 0,
});

await init();
await import("../src/time-format");

/** What the page shows for a moment, and its tooltip. Intl uses several kinds of no-break space. */
function shown(attributes: Record<string, string>): { text: string; exact: string } {
	const element = new TimeElement(attributes);
	onPage = [element];
	redraw();
	const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, " ");
	return { text: plain(element.textContent), exact: plain(element.getAttribute("data-tip") ?? "") };
}

afterEach(() => {
	locale.value = "en";
});

describe("the <time> elements of the page", () => {
	const MINUTE = 60_000;
	const DAY = 24 * 60 * MINUTE;

	test("the exact date is in the time of the machine, whatever the server wrote", () => {
		for (const moment of [
			{ datetime: "2026-02-13T20:12:05Z" },
			{ datetime: "2026-02-13T21:12:05+01:00" },
			{ datetime: "2026-02-13 20:12:05" },
			{ datetime: "2026-02-13T20:12:05.123" },
			{ "data-epoch-ms": String(Date.UTC(2026, 1, 13, 20, 12, 5)) },
		]) {
			assert.equal(shown(moment).exact, "Feb 14, 2026, 5:12 AM", JSON.stringify(moment));
		}
	});
	test("a date is in the language of the app", () => {
		locale.value = "fr";
		const moment = { datetime: "2026-02-13T20:12:05Z" };
		assert.match(shown(moment).exact, /^14 févr. 2026.*05:12$/);
		assert.equal(shown({ ...moment, "data-format": "year-month" }).text, "févr. 2026");
	});
	test("a recent moment says how long ago, with the exact date in the tooltip", () => {
		const ago = (ms: number): string => shown({ "data-epoch-ms": String(Date.now() - ms) }).text;
		assert.equal(ago(5000), "just now");
		assert.equal(ago(5 * MINUTE), "5 minutes ago");
		assert.equal(ago(DAY), "yesterday");
		assert.equal(ago(6 * DAY), "6 days ago");
		const recent = shown({ "data-epoch-ms": String(Date.now() - 5 * MINUTE) });
		assert.match(recent.exact, /^\w{3} \d+, \d{4}, \d+:\d\d [AP]M$/);
	});
	test("a moment older than a week, or to come, is a date", () => {
		for (const moment of [Date.now() - 8 * DAY, Date.now() + 5 * MINUTE]) {
			const { text, exact } = shown({ "data-epoch-ms": String(moment) });
			assert.equal(text, exact);
		}
	});
	test("a text that is not a date stays as it is", () => {
		assert.deepEqual(shown({ datetime: "soon" }), { text: "", exact: "" });
		assert.deepEqual(shown({ "data-epoch-ms": "soon" }), { text: "", exact: "" });
	});
});
