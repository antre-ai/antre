import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeEntities } from "../src/markdown/entities";
import { parseInline } from "../src/markdown/inline";
import { safeHref, safeImageSrc } from "../src/markdown/links";
import { parseMarkdown } from "../src/markdown/streaming";
import { markdownHtml } from "./markdown-html";

function html(text: string): string {
	return markdownHtml(parseMarkdown(text));
}

function inline(text: string, tail = false): string {
	return markdownHtml([{ type: "paragraph", children: parseInline(text, tail).nodes, open: false }]);
}

const A = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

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

describe("emphasis", () => {
	test("strong, em and strikethrough", () => {
		assert.equal(
			inline("**a** *b* __c__ _d_ ~~e~~"),
			"<p><strong>a</strong> <em>b</em> <strong>c</strong> <em>d</em> <del>e</del></p>",
		);
	});
	test("nests and follows the rule of three", () => {
		assert.equal(inline("*a **b** c*"), "<p><em>a <strong>b</strong> c</em></p>");
		assert.equal(inline("***both***"), "<p><em><strong>both</strong></em></p>");
		assert.equal(inline("*foo**bar**baz*"), "<p><em>foo<strong>bar</strong>baz</em></p>");
	});
	test("needs flanking runs", () => {
		assert.equal(inline("2 * 3 * 4"), "<p>2 * 3 * 4</p>");
		assert.equal(inline("snake_case_name"), "<p>snake_case_name</p>");
		assert.equal(inline("**unclosed"), "<p>**unclosed</p>");
		assert.equal(inline("a*b*c"), "<p>a<em>b</em>c</p>");
	});
	test("a single tilde is text", () => {
		assert.equal(inline("~5 to ~10 minutes"), "<p>~5 to ~10 minutes</p>");
		assert.equal(inline("~~~x~~~"), "<p>~~~x~~~</p>");
	});
	test("escapes keep markers literal", () => {
		assert.equal(inline("\\*not em\\* \\_ \\\\"), "<p>*not em* _ \\</p>");
	});
});

describe("code spans", () => {
	test("match equal backtick runs and trim one space", () => {
		assert.equal(inline("`a` `` b`c `` ```x``"), "<p><code>a</code> <code>b`c</code> ```x``</p>");
	});
	test("keep their content raw", () => {
		assert.equal(inline("`**x** &amp; <b>`"), "<p><code>**x** &amp;amp; &lt;b&gt;</code></p>");
	});
});

describe("links and images", () => {
	test("inline links with titles, nested brackets and parens", () => {
		assert.equal(
			inline('[a](https://x.y "T")'),
			'<p><a href="https://x.y" title="T" target="_blank" rel="noopener noreferrer">a</a></p>',
		);
		assert.equal(inline("[a [b] c](https://x.y/(z))"), `<p>${A("https://x.y/(z)", "a [b] c")}</p>`);
		assert.equal(inline("[a](<https://x.y/a b>)"), `<p>${A("https://x.y/a b", "a")}</p>`);
		assert.equal(inline("[**bold** link](#top)"), `<p>${A("#top", "<strong>bold</strong> link")}</p>`);
	});
	test("no links inside links, images inside links", () => {
		assert.equal(inline("[a [b](#1)](#2)"), `<p>[a ${A("#1", "b")}](#2)</p>`);
		assert.equal(
			inline("[![alt](https://i/x.png)](https://x.y)"),
			`<p>${A("https://x.y", '<img src="https://i/x.png" alt="alt" loading="lazy">')}</p>`,
		);
	});
	test("unsafe targets render as text", () => {
		assert.equal(inline("[bad](javascript:alert(1)) ![p](data:image/png;base64,AA)"), "<p><span>bad</span> p</p>");
	});
	test("brackets without a destination stay text", () => {
		assert.equal(inline("[1] and [x]: y and [a]()"), "<p>[1] and [x]: y and <span>a</span></p>");
	});
	test("autolinks: angle, URLs, www and emails", () => {
		assert.equal(
			inline("<https://z.io> <x@y.z>"),
			`<p>${A("https://z.io", "https://z.io")} ${A("mailto:x@y.z", "x@y.z")}</p>`,
		);
		assert.equal(
			inline("see https://e.com/a_b_(c)). or www.f.com, mail a.b@c.io."),
			`<p>see ${A("https://e.com/a_b_(c)", "https://e.com/a_b_(c)")}). or ${A("http://www.f.com", "www.f.com")}, mail ${A("mailto:a.b@c.io", "a.b@c.io")}.</p>`,
		);
		assert.equal(
			inline("http://localhost:8080/x"),
			`<p>${A("http://localhost:8080/x", "http://localhost:8080/x")}</p>`,
		);
		assert.equal(inline("**https://x.io**"), `<p><strong>${A("https://x.io", "https://x.io")}</strong></p>`);
	});
	test("an angle autolink with an unsafe scheme is not clickable", () => {
		assert.equal(inline("<javascript:alert(1)>"), "<p><span>javascript:alert(1)</span></p>");
	});
});

describe("text", () => {
	test("raw HTML shows as text and entities decode", () => {
		assert.equal(
			inline('<img src=x onerror="y"> &lt;b&gt; &copy;'),
			"<p>&lt;img src=x onerror=&quot;y&quot;&gt; &lt;b&gt; ©</p>",
		);
	});
	test("every newline is a break", () => {
		assert.equal(html("a\nb  \nc\\\nd"), "<p>a<br>b<br>c<br>d</p>");
	});
	test("TeX math, with prices left alone", () => {
		assert.equal(
			inline("$a_1$ \\(b\\) $$c$$ costs $5 or $10, $ x$"),
			'<p><span class="math-inline" data-tex="a_1">a_1</span> <span class="math-inline" data-tex="b">b</span> <span class="math-display" data-tex="c">c</span> costs $5 or $10, $ x$</p>',
		);
		assert.equal(inline("\\$5"), "<p>$5</p>");
		assert.equal(inline("$x*y*z$"), '<p><span class="math-inline" data-tex="x*y*z">x*y*z</span></p>');
	});
});

describe("tail mode", () => {
	test("closes what is still open", () => {
		assert.equal(inline("some **bold", true), "<p>some <strong>bold</strong></p>");
		assert.equal(inline("an *it", true), "<p>an <em>it</em></p>");
		assert.equal(inline("~~gone", true), "<p><del>gone</del></p>");
		assert.equal(inline("run `npm i", true), "<p>run <code>npm i</code></p>");
		assert.equal(inline("**a *b", true), "<p><strong>a <em>b</em></strong></p>");
	});
	test("hides a marker with nothing after it yet", () => {
		assert.equal(inline("text **", true), "<p>text </p>");
		assert.equal(inline("text `", true), "<p>text </p>");
		assert.equal(inline("text [", true), "<p>text </p>");
	});
	test("shows the text of a half-typed link", () => {
		assert.equal(inline("see [the docs](https://exa", true), "<p>see the docs</p>");
		assert.equal(inline("see [the do", true), "<p>see the do</p>");
		assert.equal(inline("see [ok](https://x.y) done", true), `<p>see ${A("https://x.y", "ok")} done</p>`);
	});
	test("leaves products and escapes alone", () => {
		assert.equal(inline("2 * 3", true), "<p>2 * 3</p>");
		assert.equal(inline("a \\*star", true), "<p>a *star</p>");
	});
	test("reports what later text could still close", () => {
		assert.equal(parseInline("**open").unresolved, true);
		assert.equal(parseInline("`open").unresolved, true);
		assert.equal(parseInline("[open").unresolved, true);
		assert.equal(parseInline("[a](http://x").unresolved, true);
		assert.equal(parseInline("ends with \\").unresolved, true);
		assert.equal(parseInline("**closed** 2 * 3 a_b [x] `c`").unresolved, false);
	});
});

describe("blocks", () => {
	test("ATX and setext headings", () => {
		assert.equal(
			html("# One\n## Two ##\n###### Six\n#NoSpace"),
			"<h1>One</h1>\n<h2>Two</h2>\n<h6>Six</h6>\n<p>#NoSpace</p>",
		);
		assert.equal(html("Title\n===\n\nSub\n---"), "<h1>Title</h1>\n<h2>Sub</h2>");
	});
	test("thematic breaks", () => {
		assert.equal(html("a\n\n***\n- - -\n___"), "<p>a</p>\n<hr>\n<hr>\n<hr>");
	});
	test("paragraphs split on blank lines", () => {
		assert.equal(html("a\nb\n\n\nc"), "<p>a<br>b</p>\n<p>c</p>");
	});
	test("fenced code keeps its text and language", () => {
		assert.equal(
			html("```js title\nconst a = 1;\n\n  b\n```"),
			'<pre class="code-block"><code data-lang="js">const a = 1;\n\n  b</code></pre>',
		);
		assert.equal(html("~~~\n```\n~~~"), '<pre class="code-block"><code>```</code></pre>');
		assert.equal(html("````md\n```\n````"), '<pre class="code-block"><code data-lang="md">```</code></pre>');
	});
	test("an unclosed fence runs to the end", () => {
		assert.equal(
			html("```py\nprint(1)\n\nprint(2)"),
			'<pre class="code-block"><code data-lang="py">print(1)\n\nprint(2)</code></pre>',
		);
	});
	test("indented code, which cannot interrupt a paragraph", () => {
		assert.equal(html("    a\n\n    b\n\nc"), '<pre class="code-block"><code>a\n\nb</code></pre>\n<p>c</p>');
		assert.equal(html("text\n    more"), "<p>text<br>more</p>");
	});
	test("code inside a list item keeps tabs past the item's indent", () => {
		assert.equal(html("- ```\n  \tx\n  ```"), '<ul><li><pre class="code-block"><code>\tx</code></pre></li></ul>');
	});
	test("block quotes, nested and lazy", () => {
		assert.equal(
			html("> a\nlazy\n> > b\n\nc"),
			"<blockquote><p>a<br>lazy</p>\n<blockquote><p>b</p></blockquote></blockquote>\n<p>c</p>",
		);
	});
	test("tight and loose lists", () => {
		assert.equal(html("- a\n- b\n  - c"), "<ul><li>a</li><li>b\n<ul><li>c</li></ul></li></ul>");
		assert.equal(html("- a\n\n- b"), "<ul><li><p>a</p></li><li><p>b</p></li></ul>");
		assert.equal(html("- a\n\n  more"), "<ul><li><p>a</p>\n<p>more</p></li></ul>");
		assert.equal(html("- a\n  - b\n\n- c"), "<ul><li><p>a</p>\n<ul><li>b</li></ul></li><li><p>c</p></li></ul>");
	});
	test("ordered lists keep their start and change with the delimiter", () => {
		assert.equal(html("3. a\n4. b\n1) c"), '<ol start="3"><li>a</li><li>b</li></ol>\n<ol><li>c</li></ol>');
		assert.equal(html("- a\n+ b"), "<ul><li>a</li></ul>\n<ul><li>b</li></ul>");
	});
	test("lists interrupt paragraphs only when unambiguous", () => {
		assert.equal(html("text\n- item"), "<p>text</p>\n<ul><li>item</li></ul>");
		assert.equal(html("in 2024\n2. not a list"), "<p>in 2024<br>2. not a list</p>");
		assert.equal(html("text\n1. item"), "<p>text</p>\n<ol><li>item</li></ol>");
	});
	test("lazy lines continue a list item", () => {
		assert.equal(html("- a\nb\n- c"), "<ul><li>a<br>b</li><li>c</li></ul>");
	});
	test("task lists", () => {
		assert.equal(
			html("- [x] done\n- [ ] todo\n- [] no"),
			'<ul><li class="task-list-item"><input type="checkbox" disabled checked> done</li><li class="task-list-item"><input type="checkbox" disabled> todo</li><li>[] no</li></ul>',
		);
	});
	test("blocks inside list items", () => {
		assert.equal(
			html("1. # Title\n   > quote"),
			"<ol><li><h1>Title</h1>\n<blockquote><p>quote</p></blockquote></li></ol>",
		);
	});
	test("pipe tables with alignment, padding and escaped pipes", () => {
		assert.equal(
			html("| a | b | c |\n|:--|:-:|--:|\n| 1 | `x\\|y` |\n| 2 | 3 | 4 | 5 |\nafter"),
			'<div class="msg-table-wrap"><table class="msg-table"><thead><tr><th class="text-left">a</th><th class="text-center">b</th><th class="text-right">c</th></tr></thead><tbody><tr><td class="text-left">1</td><td class="text-center"><code>x|y</code></td><td class="text-right"></td></tr><tr><td class="text-left">2</td><td class="text-center">3</td><td class="text-right">4</td></tr></tbody></table></div>\n<p>after</p>',
		);
	});
	test("a table needs a matching delimiter row", () => {
		assert.equal(html("| a | b |\n|---|"), "<p>| a | b |<br>|---|</p>");
		assert.equal(html("a\n---"), "<h2>a</h2>");
	});
	test("a table under paragraph lines keeps them as a paragraph", () => {
		assert.equal(
			html("Intro\n| a |\n|---|\n| 1 |"),
			'<p>Intro</p>\n<div class="msg-table-wrap"><table class="msg-table"><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>',
		);
	});
	test("ASCII tables, with ANSI colors stripped", () => {
		assert.equal(
			html("+---+---+\n| \u001b[1ma\u001b[0m | b |\n+===+===+\n| 1 |\n+---+---+\nafter"),
			'<div class="msg-table-wrap"><table class="msg-table"><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td></td></tr></tbody></table></div>\n<p>after</p>',
		);
		assert.equal(html("+---+\nnot a row"), "<p>+---+</p>\n<p>not a row</p>");
	});
	test("math blocks", () => {
		assert.equal(html("$$E = mc^2$$"), '<div class="math-display" data-tex="E = mc^2">E = mc^2</div>');
		assert.equal(html("$$\na\nb\n$$\ntext"), '<div class="math-display" data-tex="a\nb">a\nb</div>\n<p>text</p>');
		assert.equal(html("\\[\nx\n\\]"), '<div class="math-display" data-tex="x">x</div>');
		assert.equal(html("$$a$$ and more"), '<p><span class="math-display" data-tex="a">a</span> and more</p>');
	});
	test("an unclosed math block reads as text", () => {
		assert.equal(html("$$ a\nb\n\nc"), "<p>$$ a<br>b</p>\n<p>c</p>");
		assert.equal(html("$$ a"), "<p>$$ a</p>");
	});
	test("Windows line endings and NUL characters", () => {
		assert.equal(html("a\r\nb\r\n\r\n- c\u0000"), "<p>a<br>b</p>\n<ul><li>c\uFFFD</li></ul>");
	});
	test("deep nesting is capped instead of recursing without end", () => {
		const quotes = html(`${"> ".repeat(500)}deep`);
		assert.ok(quotes.split("<blockquote>").length - 1 < 30);
		assert.ok(quotes.includes("deep"));
		const lists = html(`${"- ".repeat(500)}deep`);
		assert.ok(lists.split("<ul>").length - 1 < 30);
		const stars = inline(`${"*".repeat(400)}a${"*".repeat(400)}`);
		assert.ok(stars.split("<strong>").length - 1 <= 32);
	});
});
