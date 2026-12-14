import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { markdownHtml } from "../src/markdown/html";
import { inlineStats } from "../src/markdown/inline";
import type { Block } from "../src/markdown/model";
import { BlockStream, type MarkdownBlock, parseMarkdown } from "../src/markdown/streaming";

const CORPUS: string[] = [
	"# Title\n\nHello **bold** and *em* and ~~del~~ and `code`.\nSecond line with [a link](https://x.y \"T\").\n\n---\n\nEnd.",
	"Intro:\n\n- one\n- two **2**\n  - nested *a*\n  - nested b\n\n- three\n\n1. first\n2. second\n\nAfter.",
	"- [x] shipped\n- [ ] tested\n  with a lazy\ncontinuation\n\n> quoted\n> > deeper\nlazy\n\ntext",
	"Code:\n\n```js\nconst a = `x`;\n\n// **not bold**\n```\n\nThen ~~~\n~~~py\nprint(1)\n~~~",
	"| Name | Score |\n|:-----|------:|\n| Ada | **9** |\n| Bob | `7` |\nafter the table\n\n+-----+-----+\n| key | val |\n+-----+-----+\n| a   | 1   |\n+-----+-----+\ndone",
	"Energy:\n\n$$\nE = mc^2\n$$\n\nInline $a_1^2$, \\(b\\), $$c$$ and it costs $5 or $10.\n\n\\[\nx\n\\]",
	"Setext\n======\n\nSub\n---\n\n    indented code\n    more\n\n***\n\n> # Quote heading\n> - item\n>   ```\n>   code in quote\n>   ```",
	"Links: <https://a.io>, www.b.com, c@d.io, https://e.com/f_(g).\n![img](https://i/x.png \"t\") ![bad](data:x) [js](javascript:x)",
	'Raw <b>html</b> &amp; &lt;tag&gt; and <img src=x onerror="y">\n\n\\*escaped\\* \\` and a\\\nbreak',
	"1. # Heading in item\n   > quote in item\n\n   ```sh\n   echo hi\n   ```\n2. second\n\n   paragraph in item",
	"Unclosed **bold and *em\nacross lines** done*\n\n[link\nacross](https://x.y) lines",
	"Intro\n| a | b |\n|---|---|\n| 1 | 2 |\n\n| only header |\n|:-:|",
	"a\r\nb\r\n\r\n- c\r\n- d\r\n",
	"```\nunclosed fence\n\nwith blank lines\n# not a heading",
	"$$ unclosed math\nline\n\nafter",
	"* a\n* b\n+ c\n\n10) ten\n11) eleven\n\n- \n  late content\n-\n\n  text",
	"Tabs:\n\n-\tx\n\t- y\n\n\tcode\n>\tquote",
	"**a** _b_ `c` ~~d~~ <e@f.g> &copy; $h$\n",
	"",
	"\n\n\n",
	"no trailing newline",
	"# H1 #\n## H2\n### H3\n#### H4\n##### H5\n###### H6\n####### seven",
	"- a\n\n  - b\n\n    c\n\n- d\n  e",
	"> a\n\n> b\n>\n> c",
];

function tokens(blocks: MarkdownBlock[]): Block[] {
	return blocks.map((block) => block.token);
}

function streamFinal(text: string, cuts: number[]): MarkdownBlock[] {
	const stream = new BlockStream();
	for (const cut of cuts) stream.update(text.slice(0, cut), true);
	return stream.update(text, false);
}

/** A small seeded generator, so a failing chunking can be replayed. */
function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

describe("BlockStream matches a one-shot parse", () => {
	test("whatever single place the stream pauses at", () => {
		for (const text of CORPUS) {
			const expected = parseMarkdown(text);
			for (let cut = 0; cut <= text.length; cut++) {
				assert.deepEqual(tokens(streamFinal(text, [cut])), expected, `cut at ${cut} in ${JSON.stringify(text)}`);
			}
		}
	});

	test("character by character, with finished blocks never changing", () => {
		for (const text of CORPUS) {
			const expected = parseMarkdown(text);
			const stream = new BlockStream();
			let previous: MarkdownBlock[] = [];
			for (let cut = 1; cut <= text.length; cut++) {
				const blocks = stream.update(text.slice(0, cut), true);
				const finished = blocks.filter((block) => !block.open);
				assert.deepEqual(tokens(finished), expected.slice(0, finished.length), `finished blocks at ${cut}`);
				for (const block of previous.filter((entry) => !entry.open)) {
					const same = blocks.find((entry) => entry.key === block.key);
					assert.equal(same?.token, block.token, `block ${block.key} kept its object at ${cut}`);
				}
				previous = blocks;
			}
			const done = stream.update(text, false);
			assert.deepEqual(tokens(done), expected);
			for (const block of previous.filter((entry) => !entry.open)) {
				assert.equal(done.find((entry) => entry.key === block.key)?.token, block.token);
			}
		}
	});

	test("random chunk sizes", () => {
		const next = random(42);
		for (const text of CORPUS) {
			const expected = parseMarkdown(text);
			for (let round = 0; round < 20; round++) {
				const cuts: number[] = [];
				for (let cut = 0; cut < text.length; cut += 1 + Math.floor(next() * 12)) cuts.push(cut);
				assert.deepEqual(tokens(streamFinal(text, cuts)), expected, `cuts ${cuts.join(",")}`);
			}
		}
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

	test("shows the open block as it will look and settles it when the stream ends", () => {
		const stream = new BlockStream();
		const live = stream.update("Hello **wor", true);
		assert.equal(markdownHtml(tokens(live)), "<p>Hello <strong>wor</strong></p>");
		const done = stream.update("Hello **world**", false);
		assert.equal(done.length, 1);
		assert.equal(done[0].key, live[0].key);
		assert.equal(done[0].open, false);
	});

	test("an unclosed fence stays one open code block", () => {
		const stream = new BlockStream();
		const blocks = stream.update("Intro\n\n```py\nprint(1)\n\nprint(2)", true);
		assert.equal(blocks.length, 2);
		assert.deepEqual(blocks[1].token, { type: "code", lang: "py", text: "print(1)\n\nprint(2)", open: true });
	});

	test("a code block closes, and can be highlighted, as soon as its fence does", () => {
		const stream = new BlockStream();
		const blocks = stream.update("```js\nx\n```\n", true);
		assert.equal(blocks[0].open, false);
		assert.equal(blocks[0].token.type === "code" && blocks[0].token.open, false);
	});

	test("a fence closed inside an open list is no longer open", () => {
		const stream = new BlockStream();
		const [list] = stream.update("- ```\n  x\n  ```\n- next", true);
		assert.equal(list.open, true);
		assert.ok(list.token.type === "list");
		const code = list.token.type === "list" ? list.token.items[0].children[0] : null;
		assert.equal(code?.type === "code" && code.open, false);
	});

	test("a line of markers only waits for more text", () => {
		const stream = new BlockStream();
		assert.deepEqual(tokens(stream.update("Intro\n\n``", true)).length, 1);
		assert.equal(markdownHtml(tokens(stream.update("Intro\n\n| a |\n|--", true))), "<p>Intro</p>\n<p>| a |</p>");
		const code = stream.update("Intro\n\n| a |\n|--|\n\n```\ncode\n``", true);
		assert.deepEqual(code[code.length - 1].token, { type: "code", lang: "", text: "code", open: true });
	});

	test("a half-typed link shows its text, then becomes a link", () => {
		const stream = new BlockStream();
		assert.equal(markdownHtml(tokens(stream.update("see [the docs](https://exa", true))), "<p>see the docs</p>");
		assert.equal(
			markdownHtml(tokens(stream.update("see [the docs](https://example.com) now.", true))),
			'<p>see <a href="https://example.com" target="_blank" rel="noopener noreferrer">the docs</a> now.</p>',
		);
	});

	test("starts over when the text is replaced", () => {
		const stream = new BlockStream();
		const before = stream.update("one\n\ntwo", false);
		const after = stream.update("other", false);
		assert.equal(after.length, 1);
		assert.notEqual(after[0].key, before[0].key);
	});

	test("math and ASCII tables come out as their own blocks", () => {
		const stream = new BlockStream();
		const blocks = stream.update("$$E = mc^2$$\n\n+---+\n| a |\n+---+\n", false);
		assert.deepEqual(
			blocks.map((block) => block.token.type),
			["math", "table"],
		);
	});
});

/** Characters the inline parser reads while `text` streams in chunks of `size`. */
function streamWork(text: string, size: number): number {
	const before = inlineStats.chars;
	const stream = new BlockStream();
	for (let cut = size; cut < text.length; cut += size) stream.update(text.slice(0, cut), true);
	stream.update(text, false);
	return inlineStats.chars - before;
}

describe("streaming cost", () => {
	test("a long paragraph is parsed about once, however it is split", () => {
		const text = Array.from({ length: 400 }, (_, index) => `Line ${index} has **bold** and a [link](#${index}).`).join("\n");
		assert.ok(streamWork(text, 7) < text.length * 40);
		const doubled = `${text}\n${text}`;
		assert.ok(streamWork(doubled, 7) < streamWork(text, 7) * 2.5, "work grows linearly");
	});

	test("a long code block never goes through the inline parser", () => {
		const text = `\`\`\`ts\n${Array.from({ length: 1500 }, (_, index) => `const v${index} = **${index}**;`).join("\n")}`;
		assert.equal(streamWork(text, 11), 0);
	});

	test("a long table parses each row once, plus the row being typed", () => {
		const rows = Array.from({ length: 800 }, (_, index) => `| ${index} | **${index}** |`).join("\n");
		const text = `| a | b |\n|---|---|\n${rows}`;
		assert.ok(streamWork(text, 5) < text.length * 12);
	});

	test("many top-level blocks", () => {
		const text = Array.from({ length: 500 }, (_, index) => `## H${index}\n\nPara *${index}*.\n\n- item`).join("\n\n");
		assert.ok(streamWork(text, 9) < text.length * 12);
	});
});

describe("pathological input stays fast", () => {
	const cases: Record<string, string> = {
		"unclosed openers": "*a _b ".repeat(20000),
		"unmatched closers": "a* b_ ".repeat(20000),
		"alternating runs": "**a*".repeat(20000),
		brackets: `${"[".repeat(20000)}a${"]".repeat(20000)}`,
		"unclosed links": "[a](b ".repeat(10000),
		"backtick runs": Array.from({ length: 300 }, (_, index) => "`".repeat(index + 1)).join(" a "),
		"deep quotes": `${"> ".repeat(20000)}a`,
		"deep lists": `${"- ".repeat(20000)}a`,
		"nested emphasis": `${"*a ".repeat(5000)}b${" a*".repeat(5000)}`,
		"huge table": `| a | b |\n|---|---|\n${"| 1 | 2 |\n".repeat(20000)}`,
		"unclosed fence": `\`\`\`\n${"x\n".repeat(50000)}`,
		"many entities": "&amp;&#123;&bogus;".repeat(20000),
		"long URL": `https://x.io/${"a)".repeat(20000)}`,
		"dollar signs": "$a $ b $$ c ".repeat(20000),
		"angle brackets": "<a <b@ <c: ".repeat(20000),
	};
	for (const [name, text] of Object.entries(cases)) {
		test(name, () => {
			const started = performance.now();
			const blocks = parseMarkdown(text);
			const elapsed = performance.now() - started;
			assert.ok(blocks.length > 0);
			assert.ok(markdownHtml(blocks).length > 0);
			assert.ok(elapsed < 2000, `${name} took ${elapsed.toFixed(0)} ms`);
		});
	}
});
