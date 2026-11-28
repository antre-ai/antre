import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeEntities } from "../src/markdown/entities";
import { parseAsciiTable } from "../src/markdown/lexer";
import { safeHref, safeImageSrc } from "../src/markdown/links";
import { BlockStream, repairPartialMarkdown } from "../src/markdown/streaming";

describe("decodeEntities", () => {
	test("decodes named and numeric entities", () => {
		assert.equal(decodeEntities("a &amp; b &lt;c&gt; &#39;q&#x27; &hellip;"), "a & b <c> 'q' …");
	});
	test("leaves unknown or invalid entities as they are", () => {
		assert.equal(decodeEntities("&bogus; &#0; &#xD800; plain"), "&bogus; &#0; &#xD800; plain");
	});
});

describe("link filtering", () => {
	test("keeps web, mail and anchor links", () => {
		assert.equal(safeHref(" https://example.com "), "https://example.com");
		assert.equal(safeHref("mailto:a@b.c"), "mailto:a@b.c");
		assert.equal(safeHref("#top"), "#top");
	});
	test("drops script and data URLs", () => {
		assert.equal(safeHref("javascript:alert(1)"), null);
		assert.equal(safeHref("data:text/html,x"), null);
		assert.equal(safeHref(undefined), null);
	});
	test("loads only web images", () => {
		assert.equal(safeImageSrc("https://x/y.png"), "https://x/y.png");
		assert.equal(safeImageSrc("data:image/png;base64,AAA"), null);
	});
});

describe("ASCII tables", () => {
	test("parse into a header and rows of equal width", () => {
		const table = parseAsciiTable("+---+---+\n| a | b |\n+===+===+\n| 1 |\n+---+---+\nafter");
		assert.ok(table);
		assert.deepEqual(table.header, ["a", "b"]);
		assert.deepEqual(table.rows, [["1", ""]]);
		assert.equal(table.raw, "+---+---+\n| a | b |\n+===+===+\n| 1 |\n+---+---+\n");
	});
	test("need a border line first", () => {
		assert.equal(parseAsciiTable("| a | b |"), null);
	});
});

describe("repairPartialMarkdown", () => {
	test("closes open emphasis, strikethrough and code spans", () => {
		assert.equal(repairPartialMarkdown("some **bold"), "some **bold**");
		assert.equal(repairPartialMarkdown("an *it"), "an *it*");
		assert.equal(repairPartialMarkdown("~~gone"), "~~gone~~");
		assert.equal(repairPartialMarkdown("run `npm i"), "run `npm i`");
		assert.equal(repairPartialMarkdown("**a *b"), "**a *b***");
	});
	test("drops a marker with nothing after it yet", () => {
		assert.equal(repairPartialMarkdown("text **"), "text");
		assert.equal(repairPartialMarkdown("text `"), "text");
	});
	test("shows the text of a half-typed link", () => {
		assert.equal(repairPartialMarkdown("see [the docs](https://exa"), "see the docs");
		assert.equal(repairPartialMarkdown("see [the do"), "see the do");
		assert.equal(repairPartialMarkdown("see [ok](https://x.y) done"), "see [ok](https://x.y) done");
	});
	test("leaves list bullets, products and escapes alone", () => {
		assert.equal(repairPartialMarkdown("* item"), "* item");
		assert.equal(repairPartialMarkdown("2 * 3"), "2 * 3");
		assert.equal(repairPartialMarkdown("a \\*star"), "a \\*star");
		assert.equal(repairPartialMarkdown("closed **bold** text"), "closed **bold** text");
	});
	test("never touches fenced code", () => {
		assert.equal(repairPartialMarkdown("```js\nconst a = `x"), "```js\nconst a = `x");
	});
});

describe("BlockStream", () => {
	test("keeps finished blocks as the same objects while the reply grows", () => {
		const stream = new BlockStream();
		const first = stream.update("# Title\n\nPara", true);
		assert.equal(first.length, 2);
		assert.equal(first[0].open, false);
		assert.equal(first[1].open, true);
		const second = stream.update("# Title\n\nParagraph done.\n\n- item", true);
		assert.equal(second.length, 3);
		assert.equal(second[0], first[0]);
		assert.equal(second[1].key, first[1].key);
		assert.equal(second[1].open, false);
		assert.equal(second[2].token.type, "list");
	});

	test("shows the open block repaired and settles it when the stream ends", () => {
		const stream = new BlockStream();
		const live = stream.update("Hello **wor", true);
		assert.equal(live.length, 1);
		const paragraph = live[0].token as { tokens: { type: string }[] };
		assert.ok(paragraph.tokens.some((token) => token.type === "strong"));
		const done = stream.update("Hello **world**", false);
		assert.equal(done.length, 1);
		assert.equal(done[0].key, live[0].key);
		assert.equal(done[0].open, false);
	});

	test("an unclosed fence stays one open code block", () => {
		const stream = new BlockStream();
		const blocks = stream.update("Intro\n\n```py\nprint(1)\n\nprint(2)", true);
		assert.equal(blocks.length, 2);
		assert.equal(blocks[1].token.type, "code");
		assert.equal((blocks[1].token as { text: string }).text, "print(1)\n\nprint(2)");
	});

	test("starts over when the text is replaced", () => {
		const stream = new BlockStream();
		const before = stream.update("one\n\ntwo", false);
		const after = stream.update("other", false);
		assert.equal(after.length, 1);
		assert.notEqual(after[0].key, before[0].key);
	});

	test("lexes only the text after the finished blocks", () => {
		const stream = new BlockStream();
		const long = Array.from({ length: 50 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
		const first = stream.update(`${long}\n\nTail`, true);
		const next = stream.update(`${long}\n\nTail grows`, true);
		assert.equal(next.length, first.length);
		for (let i = 0; i < first.length - 1; i++) assert.equal(next[i], first[i]);
	});

	test("math and ASCII tables come out as their own tokens", () => {
		const stream = new BlockStream();
		const blocks = stream.update("$$E = mc^2$$\n\n+---+\n| a |\n+---+\n", false);
		assert.deepEqual(
			blocks.map((block) => block.token.type),
			["mathBlock", "asciiTable"],
		);
	});
});
