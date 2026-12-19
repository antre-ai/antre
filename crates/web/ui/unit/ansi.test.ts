import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAnsi } from "../src/ansi";

const ESC = "\u001b";

function styleOf(codes: string) {
	return parseAnsi(`${ESC}[${codes}mtext${ESC}[0m`)[0]?.style;
}

test("the basic colours are tokens, so they follow the theme", () => {
	assert.equal(styleOf("32")?.color, "var(--state-ok)");
	assert.equal(styleOf("91")?.color, "var(--state-error)");
	assert.equal(styleOf("38;5;2")?.color, "var(--state-ok)");
	assert.equal(styleOf("41")?.background, "var(--state-error)");
});

test("black and white text stays readable, alone and on a colour", () => {
	assert.equal(styleOf("30")?.color, "var(--ink-muted)");
	assert.equal(styleOf("37")?.color, "var(--ink)");
	assert.equal(styleOf("30;42")?.color, "var(--ground)");
	assert.equal(styleOf("37;42")?.color, "var(--ground)");
	assert.equal(styleOf("37;40")?.color, "var(--ink)");
});

test("the colours a program chose itself are kept", () => {
	assert.equal(styleOf("38;2;1;2;3")?.color, "rgb(1, 2, 3)");
	assert.equal(styleOf("38;5;196")?.color, "rgb(255, 0, 0)");
	assert.equal(styleOf("38;5;300")?.color, undefined);
});

test("links keep only web addresses, other sequences are dropped", () => {
	const [link, after] = parseAnsi(`${ESC}]8;;https://example.com${ESC}\\PR${ESC}]8;;${ESC}\\ done${ESC}[2K`);
	assert.equal(link?.href, "https://example.com");
	assert.equal(after?.text, " done");
	assert.equal(parseAnsi(`${ESC}]8;;javascript:alert(1)\u0007x`)[0]?.href, undefined);
});
