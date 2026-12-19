import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { FileDiff } from "../src/pages/chat/panes/changes/api";
import type { GitRepo, PrInfo } from "../src/pages/chat/panes/git/api";
import { numberTabs } from "../src/pages/chat/panes/terminal/api";

// What `helpers.ts` and `state.ts` touch when they load.
Object.assign(globalThis, {
	window: globalThis,
	document: { addEventListener() {} },
	localStorage: { getItem: () => null, setItem() {} },
});

describe("numberTabs", () => {
	const number = (titles: string[], cwd: string | null) => [
		...numberTabs(titles.map((title, index) => ({ id: String(index), title, cwd, sandbox: false }))).values(),
	];

	test("keeps the count of the server, so a name stays when another tab closes", () => {
		assert.deepEqual(number(["app", "app 2", "app 3"], "/work/app"), [1, 2, 3]);
		assert.deepEqual(number(["app", "app 3"], "/work/app"), [1, 3]);
	});

	test("does not take a number that belongs to the folder", () => {
		assert.deepEqual(number(["release 2026", "release 2026 2"], "/work/release 2026"), [1, 2]);
	});

	test("never gives the same number twice", () => {
		assert.deepEqual(number(["app", "app", "app 2"], "/work/app"), [1, 2, 3]);
		assert.deepEqual(number(["one", "two"], null), [1, 2]);
		assert.deepEqual(number([], "/work/app"), []);
	});

	test("counts over the folders of a session that changed project", () => {
		const tab = (title: string, cwd: string) => ({ id: title, title, cwd, sandbox: false });
		const tabs = [tab("app", "/work/app"), tab("site 2", "/work/site")];
		assert.deepEqual([...numberTabs(tabs).values()], [1, 2]);
	});
});

describe("nextStep", () => {
	let nextStep: typeof import("../src/pages/chat/panes/git/api").nextStep;
	before(async () => {
		({ nextStep } = await import("../src/pages/chat/panes/git/api"));
	});

	const repo = (changes: Partial<GitRepo> = {}): GitRepo => ({
		root: "/work/app",
		worktree: true,
		base: "main",
		shared: false,
		hasOrigin: true,
		remote: null,
		branch: "antre/one",
		head: "abc",
		upstream: "origin/antre/one",
		ahead: 0,
		behind: 0,
		files: [],
		...changes,
	});
	const staged = {
		path: "a.txt",
		staged: "added",
		unstaged: null,
		untracked: false,
		conflicted: false,
	} satisfies GitRepo["files"][number];
	const info = (state?: "open" | "merged" | "closed"): PrInfo => ({
		pr: state
			? { number: 1, url: "", title: "", state, base: "main", headSha: "abc", conflicted: false }
			: null,
		checks: null,
		unavailable: null,
	});

	test("goes from the commit to the push, the pull request, then the archive", () => {
		assert.equal(nextStep(repo({ files: [staged], ahead: 1 }), info()), "commit");
		assert.equal(nextStep(repo({ ahead: 1 }), info()), "push");
		assert.equal(nextStep(repo({ upstream: null }), info()), "push");
		assert.equal(nextStep(repo(), info()), "createPull");
		assert.equal(nextStep(repo(), info("merged")), "archive");
		assert.equal(nextStep(repo(), info("closed")), "archive");
	});

	test("goes to the archive after a merge that deleted the branch, unless there are new commits", () => {
		assert.equal(nextStep(repo({ upstream: null }), info("merged")), "archive");
		assert.equal(nextStep(repo({ upstream: null, head: "def" }), info("merged")), "push");
		assert.equal(nextStep(repo({ ahead: 1, head: "def" }), info("merged")), "push");
	});

	test("proposes nothing when nothing is waited for", () => {
		assert.equal(nextStep(repo(), info("open")), null);
		assert.equal(nextStep(repo(), undefined), null);
		assert.equal(nextStep(repo(), { ...info(), unavailable: "noToken" }), null);
		assert.equal(nextStep(repo({ files: [{ ...staged, staged: null, untracked: true }] }), info("open")), null);
		assert.equal(nextStep(repo({ shared: true, ahead: 1, upstream: null }), info()), null);
	});
});

describe("followLine", () => {
	let followLine: typeof import("../src/pages/chat/panes/changes/api").followLine;
	before(async () => {
		({ followLine } = await import("../src/pages/chat/panes/changes/api"));
	});

	const diff = (...lines: Array<[old: number | null, now: number | null, text: string]>): FileDiff => ({
		kind: "text",
		path: "a.ts",
		status: "modified",
		hunks: [
			{
				oldStart: 1,
				newStart: 1,
				lines: lines.map(([oldLine, newLine, text]) => ({ kind: "context", oldLine, newLine, text })),
			},
		],
	});

	test("finds the same code under another number, the nearest one when there are several", () => {
		const place = { line: 10, side: "new", code: "}" } as const;
		assert.equal(followLine(diff([8, 8, "}"], [20, 40, "}"]), place)?.line, 8);
		assert.equal(followLine(diff([1, 1, "}"], [10, 12, "}"]), place)?.line, 12);
	});

	test("finds nothing when the code is gone, or is on the other side", () => {
		const place = { line: 10, side: "old", code: "}" } as const;
		assert.equal(followLine(diff([10, 10, "}"]), place), null);
		assert.equal(followLine(diff([10, null, "{"]), place), null);
		assert.equal(followLine({ kind: "binary", path: "a.ts", status: "modified" }, place), null);
		assert.equal(followLine(diff([11, null, "}"]), place)?.line, 11);
	});
});
