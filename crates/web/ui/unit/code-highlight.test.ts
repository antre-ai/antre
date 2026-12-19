import assert from "node:assert/strict";
import test from "node:test";
import { type CodeToken, highlightToTokens } from "../src/code-highlight";

async function colors(code: string, lang: string): Promise<Record<string, string>> {
	const lines = (await highlightToTokens(code, lang)) as CodeToken[][];
	return Object.fromEntries(lines.flat().map((token) => [token.content.trim(), token.style.color ?? ""]));
}

test("code is drawn in the colour tokens of the app", async () => {
	const rust = await colors('// why\nfn main() { let size: Vec<u32> = 42; say("hi"); }', "rust");
	assert.equal(rust["// why"], "var(--code-comment)");
	assert.equal(rust.fn, "var(--code-keyword)");
	assert.equal(rust.main, "var(--code-function)");
	assert.equal(rust.Vec, "var(--code-type)");
	assert.equal(rust["42"], "var(--code-number)");
	assert.equal(rust['"hi"'], "var(--code-string)");
});

test("a diff tells what was added from what was removed", async () => {
	const diff = await colors("-old\n+new", "diff");
	assert.deepEqual(diff, { "-old": "var(--state-error)", "+new": "var(--code-string)" });
});

test("no token keeps a colour of its own", async () => {
	const samples: [code: string, lang: string][] = [
		["const answer = { a: 1, b: `x${2}` };\nexport class Box extends Map<string, number> {}", "ts"],
		["def run(path: str) -> None:\n    return print(f'{path!r}', True)", "python"],
		['<a href="x" class=y>text &amp; more</a>', "html"],
		[".a > b { color: #fff; margin: 0 auto }", "css"],
		['{"key": [1, true, null, "\\n"]}', "json"],
		["# Title\n\n**bold** `code` [link](https://example.com)\n> quote", "markdown"],
		["for f in *.rs; do echo \"$f\" | grep -v x && exit 1; done", "bash"],
	];
	for (const [code, lang] of samples) {
		for (const color of Object.values(await colors(code, lang))) {
			assert.match(color, /^var\(--(code|state)-[a-z]+\)$/, lang);
		}
	}
});

test("an unknown language has no colours", async () => {
	assert.equal(await highlightToTokens("x", "no-such-language"), null);
});
