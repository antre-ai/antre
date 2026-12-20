// The colours written outside `tokens.css` by what is drawn before it, or without it.

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

const sheet = readFileSync("src/theme/tokens.css", "utf8");

/** The value of a token: `tokens.css` writes the dark theme first, then the light one. */
function token(name: string): { dark: string; light: string } {
	const [dark, light] = [...sheet.matchAll(new RegExp(`^\\s*--${name}: (#[0-9a-f]{6});`, "gm"))].map(
		([, value]) => value,
	);
	return { dark, light };
}

describe("the colours of the theme", () => {
	test("are those that a page paints before its stylesheet", () => {
		const ground = token("ground");
		const ink = token("ink");
		const pages = globSync("../src/templates/*.html").filter((file) =>
			readFileSync(file, "utf8").includes("documentElement.style"),
		);
		assert.ok(pages.length >= 3, pages.join(", "));
		for (const file of pages) {
			const html = readFileSync(file, "utf8");
			assert.ok(html.includes(`style.background=t==="dark"?"${ground.dark}":"${ground.light}"`), file);
			assert.ok(html.includes(`style.color=t==="dark"?"${ink.dark}":"${ink.light}"`), file);
		}
	});

	test("are those of the documentation", () => {
		const docs = readFileSync("../../../docs/src/styles/global.css", "utf8");
		const pairs = {
			bg: "ground",
			text: "ink",
			"text-strong": "ink-strong",
			"text-muted": "ink-muted",
			"text-faint": "ink-faint",
			border: "line",
			"border-strong": "line-strong",
			accent: "lake",
			"accent-soft": "lake-wash",
		};
		for (const [name, source] of Object.entries(pairs)) {
			const [light, dark] = [...docs.matchAll(new RegExp(`^\\s*--${name}: (#[0-9a-f]{6});`, "gm"))].map(
				([, value]) => value,
			);
			assert.deepEqual({ light, dark }, { ...token(source) }, name);
		}
	});
});
