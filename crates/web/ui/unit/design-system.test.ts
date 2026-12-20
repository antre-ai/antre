// The guard of the design system: raw controls, old classes and colours written by hand outside the component library.
// docs/src/design-system.md says what to use instead.

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { checkScript, checkSheet, type Finding, readVocabulary } from "./design-rules";

interface Exception {
	file: string;
	rule: string;
	/** How many the file has. A new one needs a reason of its own. */
	count: number;
	why: string;
}

const EXCEPTIONS: Exception[] = [
	{
		file: "src/clipboard.ts",
		rule: "raw control",
		count: 1,
		why: "a hidden text area is the only way to copy where the browser refuses the clipboard API",
	},
	{
		file: "src/markdown/MarkdownBlocks.tsx",
		rule: "raw control",
		count: 1,
		why: "the box of a task list shows the state of a line of text, and nobody can press it",
	},
	{
		file: "src/onboarding/steps/IdentityStep.tsx",
		rule: "emoji",
		count: 1,
		why: "the first picture of an agent is an emoji that its owner can change",
	},
	{
		file: "src/pages/chat/Composer.tsx",
		rule: "raw control",
		count: 1,
		why: "the message box grows inside the frame of the composer, and Textarea draws a frame of its own",
	},
	{
		file: "src/pages/chat/canvas/snippets.ts",
		rule: "inline style",
		count: 1,
		why: "it is the document of a frame, where no sheet of the app applies",
	},
	{
		file: "src/pages/chat/panes/FileRow.tsx",
		rule: "raw control",
		count: 1,
		why: "the panes list hundreds of files, in rows denser than those of ListRow",
	},
	{
		file: "src/pages/chat/panes/changes/ChangesPane.tsx",
		rule: "raw control",
		count: 1,
		why: "the button is the line number of a diff, as high as a line of code",
	},
	{
		file: "src/pages/chat/transcript/media.tsx",
		rule: "raw control",
		count: 1,
		why: "the picture itself is the button",
	},
	{
		file: "src/pages/sections/AntreDataSection.tsx",
		rule: "native tooltip",
		count: 1,
		why: "it is the name of a hidden frame, which only its title can give",
	},
	{
		file: "src/share/share.css",
		rule: "restyles the library (an-prose)",
		count: 5,
		why: "the page of a shared conversation is read like an article, and its template writes the bubbles of the thread",
	},
	{
		file: "src/share/share.css",
		rule: "restyles the library (an-term)",
		count: 1,
		why: "the template cannot use the component that limits the height of what a program wrote",
	},
	{
		file: "src/styles/composer.css",
		rule: "restyles the library (an-btn)",
		count: 2,
		why: "the send button is the only round and filled icon button of the app",
	},
	{
		file: "src/styles/shell.css",
		rule: "restyles the library (an-btn)",
		count: 1,
		why: "the row of the account fills the width of the sidebar, with its name at the start",
	},
];

const read = (file: string): string => readFileSync(file, "utf8");
const sheets = globSync("src/**/*.css").sort();
const scripts = globSync("src/**/*.{ts,tsx}")
	.filter((file) => !/^src\/(?:locales|theme|components\/ui)\//.test(file))
	.sort();
const words = readVocabulary({ ui: read("src/theme/ui.css"), all: sheets.map(read).join("\n") });

const inScript = (source: string): string[] => checkScript("a.tsx", source, words).map(({ rule }) => rule);
const inSheet = (source: string): string[] => checkSheet("a.css", source, words).map(({ rule }) => rule);

describe("the design system", () => {
	test("is what every page is made of", () => {
		const found: Finding[] = [
			...scripts.flatMap((file) => checkScript(file, read(file), words)),
			...sheets.filter((file) => !file.startsWith("src/theme/")).flatMap((file) => checkSheet(file, read(file), words)),
		];
		const problems: string[] = [];
		for (const [key, list] of Map.groupBy(found, ({ file, rule }) => `${file} ${rule}`)) {
			const allowed = EXCEPTIONS.find(({ file, rule }) => `${file} ${rule}` === key)?.count ?? 0;
			if (list.length > allowed)
				problems.push(...list.map(({ file, line, rule, text }) => `${file}:${line} ${rule}: ${text}`));
		}
		assert.deepEqual(problems, [], "use the library (docs/src/design-system.md), or add an exception with its reason");
	});

	test("has no exception left without a use", () => {
		const count = ({ file, rule }: Exception): number =>
			(file.endsWith(".css") ? checkSheet : checkScript)(file, read(file), words).filter((one) => one.rule === rule)
				.length;
		assert.deepEqual(
			EXCEPTIONS.filter((one) => count(one) !== one.count).map(
				(one) => `${one.file} ${one.rule}: ${count(one)}, not ${one.count}`,
			),
			[],
		);
	});
});

describe("its rules", () => {
	test("see a control drawn by hand", () => {
		assert.deepEqual(inScript('<button type="button">'), ["raw control"]);
		assert.deepEqual(inScript('document.createElement("select")'), ["raw control"]);
		assert.deepEqual(inScript('<input\n\tonChange={(event) => pick(event)}\n\ttype="file"\n/>'), []);
		assert.deepEqual(inScript("<Button>"), []);
		assert.deepEqual(inScript("const inputs: Array<input> = [];"), []);
	});

	test("see a tooltip that the browser draws", () => {
		assert.deepEqual(inScript("<span\n\tonClick={() => open()}\n\ttitle={name}\n>"), ["native tooltip"]);
		assert.deepEqual(inScript("dot.title = text;"), ["native tooltip"]);
		assert.deepEqual(inScript("document.title = text;"), []);
		assert.deepEqual(inScript("<iframe title={name} />"), []);
		assert.deepEqual(inScript("<span {...tipAttributes({ title: name })}>"), []);
		assert.deepEqual(inScript("<Section title={name}>"), []);
	});

	test("see a status region that is not in the page until it speaks", () => {
		assert.deepEqual(inScript('<div role="status" className="empty:hidden">'), ["hidden status region"]);
		assert.deepEqual(inScript('<div\n\taria-live="polite"\n\tclassName="flex empty:hidden"\n>'), [
			"hidden status region",
		]);
		assert.deepEqual(inScript('<div role="status" className="empty:absolute">'), []);
		assert.deepEqual(inScript('<div className="empty:hidden">'), []);
	});

	test("see a colour that is not a token", () => {
		assert.deepEqual(inScript('<p className="text-red-500">'), ["hard-coded colour"]);
		assert.deepEqual(inScript('const tone = "#ff8800";'), ["hard-coded colour"]);
		assert.deepEqual(inScript('<p className="text-state-error">'), []);
		assert.deepEqual(inSheet("  color: rgb(0 0 0 / 0.5);"), ["hard-coded colour"]);
		assert.deepEqual(inSheet("  color: var(--ink);"), []);
		assert.deepEqual(inSheet("  color: var(--inkk);"), ["unknown property --inkk"]);
	});

	test("see a sheet that changes the library", () => {
		assert.deepEqual(inSheet(".page .an-btn {"), ["restyles the library (an-btn)"]);
		assert.deepEqual(inSheet("button {"), ["element styled everywhere"]);
		assert.deepEqual(inSheet(".page .an-btn { margin: 0; }"), ["restyles the library (an-btn)"]);
		assert.deepEqual(inSheet(".page-title {"), []);
		assert.deepEqual(inSheet(".page > li { margin: 0; }"), []);
		assert.deepEqual(inSheet(".page:has(.an-btn) {"), []);
		assert.deepEqual(inSheet(".page > .an-i { color: var(--ink); }"), []);
	});

	test("see HTML written into the page", () => {
		assert.deepEqual(inScript("<div dangerouslySetInnerHTML={{ __html: html }} />"), ["raw HTML"]);
		assert.deepEqual(inScript("holder.innerHTML = text;"), ["raw HTML"]);
		assert.deepEqual(inScript('if (holder.innerHTML === "") return;'), []);
	});

	test("leave comments alone", () => {
		assert.deepEqual(inScript("// a <button> in a comment"), []);
	});
});
