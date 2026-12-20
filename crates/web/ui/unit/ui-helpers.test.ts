import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isAccepted } from "../src/components/ui/accept";
import {
	cycleActive,
	matchOptions,
	moveActive,
	movePage,
	optionKey,
	rowOf,
	showGroups,
	titleKey,
} from "../src/components/ui/combobox-options";
import { hangPopover, placePopover } from "../src/components/ui/place";
import { plainText } from "../src/components/ui/plain-text";
import { nextIndex } from "../src/components/ui/roving";

describe("placePopover", () => {
	const viewport = { width: 400, height: 600 };
	const anchor = { left: 100, right: 180, top: 100, bottom: 130 };
	const box = { width: 200, height: 150 };

	test("goes under the anchor, on its left edge", () => {
		assert.deepEqual(placePopover(anchor, box, { viewport }), { left: 100, top: 134 });
	});
	test("lines up with the middle or the right edge", () => {
		assert.equal(placePopover({ ...anchor, left: 240, right: 320 }, box, { viewport, align: "end" }).left, 120);
		assert.equal(placePopover({ ...anchor, left: 160, right: 240 }, box, { viewport, align: "center" }).left, 100);
	});
	test("goes above when there is no room under", () => {
		assert.equal(placePopover({ ...anchor, top: 500, bottom: 530 }, box, { viewport }).top, 346);
	});
	test("goes beside the anchor when it is too tall for both sides", () => {
		const tall = { width: 200, height: 500 };
		const low = { ...anchor, top: 280, bottom: 310 };
		assert.equal(placePopover(low, tall, { viewport, align: "end" }).left, 184);
		assert.equal(placePopover({ ...low, left: 300, right: 330 }, tall, { viewport, align: "end" }).left, 96);
	});
	test("stays in the window, even when it is too tall for both sides", () => {
		assert.equal(placePopover({ ...anchor, left: 350, right: 390 }, box, { viewport }).left, 192);
		const tall = placePopover({ ...anchor, top: 280, bottom: 310 }, { width: 200, height: 500 }, { viewport });
		assert.equal(tall.top, 92);
		assert.equal(placePopover(anchor, { width: 200, height: 900 }, { viewport }).top, 8);
	});
});

describe("hangPopover", () => {
	const viewport = { width: 400, height: 600 };
	const low = { left: 100, right: 180, top: 400, bottom: 430 };

	test("hangs under its anchor while it fits, capped to the room there", () => {
		assert.deepEqual(hangPopover(low, { width: 200, height: 100 }, "below", { viewport }), {
			side: "below",
			left: 100,
			offset: 434,
			maxHeight: 158,
		});
	});
	test("goes above when it grows, measured from the bottom of the window", () => {
		assert.deepEqual(hangPopover(low, { width: 200, height: 300 }, "below", { viewport }), {
			side: "above",
			left: 100,
			offset: 204,
			maxHeight: 388,
		});
	});
	test("stays above when it shrinks, and where there is more room when it fits nowhere", () => {
		assert.equal(hangPopover(low, { width: 200, height: 50 }, "above", { viewport }).side, "above");
		const high = { ...low, top: 200, bottom: 230 };
		assert.equal(hangPopover(high, { width: 200, height: 500 }, "below", { viewport }).side, "below");
	});
	test("stays in the window", () => {
		assert.equal(hangPopover({ ...low, left: 350 }, { width: 200, height: 50 }, "below", { viewport }).left, 192);
	});
});

describe("nextIndex", () => {
	test("moves with the arrows and goes round", () => {
		assert.equal(nextIndex("ArrowRight", 0, 3), 1);
		assert.equal(nextIndex("ArrowRight", 2, 3), 0);
		assert.equal(nextIndex("ArrowLeft", 0, 3), 2);
	});
	test("takes the up and down arrows only in a grid", () => {
		assert.equal(nextIndex("ArrowDown", 0, 3), -1);
		assert.equal(nextIndex("ArrowDown", 0, 3, "both"), 1);
		assert.equal(nextIndex("ArrowUp", 0, 3, "both"), 2);
	});
	test("goes to the ends, ignores other keys and empty groups", () => {
		assert.equal(nextIndex("End", 0, 3), 2);
		assert.equal(nextIndex("Home", 2, 3), 0);
		assert.equal(nextIndex("a", 0, 3), -1);
		assert.equal(nextIndex("ArrowRight", 0, 0), -1);
	});
});

describe("matchOptions", () => {
	const options = [
		{ value: "opus-5", label: "Claude Opus", meta: "Anthropic" },
		{ value: "qwen", label: "Qwen Coder", meta: "Ollama", group: "On this computer" },
	];
	const found = (query: string): string[] => matchOptions(options, query).map((option) => option.value);

	test("keeps everything without a query", () => {
		assert.deepEqual(found("  "), ["opus-5", "qwen"]);
	});
	test("looks in the label, the value, the second text and the group", () => {
		assert.deepEqual(found("OPUS"), ["opus-5"]);
		assert.deepEqual(found("opus-5"), ["opus-5"]);
		assert.deepEqual(found("ollama"), ["qwen"]);
		assert.deepEqual(found("computer"), ["qwen"]);
	});
	test("wants every word, in any order", () => {
		assert.deepEqual(found("coder qwen"), ["qwen"]);
		assert.deepEqual(found("coder opus"), []);
	});
	test("does not look at the accents", () => {
		const places = [
			{ value: "a", label: "Réglages de la mémoire" },
			{ value: "b", label: "L’accueil" },
		];
		const value = (query: string): string[] => matchOptions(places, query).map((option) => option.value);
		assert.deepEqual(value("memoire"), ["a"]);
		assert.deepEqual(value("RÉGLAGES"), ["a"]);
		assert.deepEqual(value("l'accueil"), ["b"]);
	});
	test("the arrows skip what is disabled and stop at the ends", () => {
		const rows = [options[0], { value: "old", label: "Old", disabled: true }, options[1]];
		assert.equal(moveActive(rows, 0, 1), 2);
		assert.equal(moveActive(rows, 2, 1), 2);
		assert.equal(moveActive(rows, 2, -1), 0);
	});
	test("in a list driven by a field the arrows go round, and reach an end when nothing is highlighted", () => {
		const rows = [options[0], { value: "old", label: "Old", disabled: true }, options[1]];
		assert.equal(cycleActive(rows, 2, 1), 0);
		assert.equal(cycleActive(rows, 0, -1), 2);
		assert.equal(cycleActive(rows, -1, -1), 2);
		assert.equal(cycleActive(rows, -1, 1), 0);
		assert.equal(cycleActive([options[0]], 0, 1), 0);
	});
	test("a page stops on the nearest row that can be picked, and stays when there is none", () => {
		const rows = ["a", "b", "c", "d"].map((value) => ({ value, label: value, disabled: value > "b" }));
		assert.equal(movePage(rows, 1, 10), 1);
		assert.equal(movePage(rows, 1, -10), 0);
		assert.equal(movePage([...rows].reverse(), 3, -10), 2);
		assert.equal(movePage([], 0, 10), 0);
	});
});

describe("showGroups", () => {
	const options = [
		{ value: "first", label: "First" },
		{ value: "opus", label: "Opus", group: "Anthropic" },
		{ value: "codex", label: "Codex", group: "OpenAI", disabledReason: "Limit reached" },
		{ value: "mini", label: "Mini", group: "OpenAI" },
	];
	const details = [{ name: "Anthropic", folded: true }, { name: "OpenAI", status: "1 limit" }, { name: "Nobody" }];
	const groups = showGroups(options, details, (group) => group.folded);
	const rows = groups.flatMap((group) => (group.title ? [group.title, ...group.rows] : group.rows));

	test("hides the options of a folded group, whose title can be reached", () => {
		assert.deepEqual(
			groups.map((group) => [group.name, group.status, group.folded, group.rows.length, group.title?.key]),
			[
				[undefined, undefined, undefined, 1, undefined],
				["Anthropic", undefined, true, 0, titleKey("Anthropic")],
				["OpenAI", "1 limit", undefined, 2, undefined],
			],
		);
	});
	test("an option with a reason cannot be picked, and the arrows stop on it", () => {
		const given = [...options, { value: "old", label: "Old", disabled: true }];
		const [first, , codex, mini, old] = showGroups(given, details, (group) => group.folded)
			.flatMap((group) => (group.title ? [group.title, ...group.rows] : group.rows))
			.map(({ disabled, blocked }) => ({ disabled, blocked }));
		assert.deepEqual([first, mini], Array(2).fill({ disabled: false, blocked: false }));
		assert.deepEqual(codex, { disabled: false, blocked: true });
		assert.deepEqual(old, { disabled: true, blocked: false });
		assert.equal(moveActive(rows, 1, 1), 2);
	});
	test("starts on the first row asked for that is there", () => {
		assert.equal(rowOf(rows, optionKey("mini")), 3);
		assert.equal(rowOf(rows, titleKey("Anthropic")), 1);
		assert.equal(rowOf(rows, null, optionKey("opus"), titleKey("Anthropic")), 1);
		assert.equal(rowOf(rows, optionKey("codex")), 2);
	});
	test("else on the first option that can be picked, else on a title", () => {
		assert.equal(rowOf(rows, undefined), 0);
		assert.equal(rowOf(rows.slice(2)), 1);
		assert.equal(rowOf(rows.slice(1, 3)), 0);
		assert.equal(rowOf(rows.slice(2, 3)), -1);
		assert.equal(rowOf([]), -1);
	});
});

describe("isAccepted", () => {
	const file = (name: string, type = ""): { name: string; type: string } => ({ name, type });

	test("knows endings, types and families of types", () => {
		assert.equal(isAccepted(file("Backup.TAR.GZ"), ".tar.gz, .tgz"), true);
		assert.equal(isAccepted(file("backup.gz"), ".tar.gz,.tgz"), false);
		assert.equal(isAccepted(file("logo", "image/png"), "image/*"), true);
		assert.equal(isAccepted(file("logo", "image/png"), "image/jpeg,image/png"), true);
		assert.equal(isAccepted(file("notes.md", "text/markdown"), "image/*"), false);
	});
	test("takes everything without a rule", () => {
		assert.equal(isAccepted(file("a.bin"), undefined), true);
		assert.equal(isAccepted(file("a.bin"), " "), true);
	});
});

describe("plainText", () => {
	test("joins texts and numbers, and gives up on markup", () => {
		assert.equal(plainText("Save"), "Save");
		assert.equal(plainText(["Delete ", 3, null, false, " files"]), "Delete 3 files");
		assert.equal(plainText([]), undefined);
		assert.equal(plainText([null, false]), undefined);
		assert.equal(plainText({ type: "b", props: {} } as never), undefined);
	});
});
