import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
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
		...numberTabs(
			titles.map((title, index) => ({ id: String(index), title })),
			cwd,
		).values(),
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

	test("proposes nothing when nothing is waited for", () => {
		assert.equal(nextStep(repo(), info("open")), null);
		assert.equal(nextStep(repo(), undefined), null);
		assert.equal(nextStep(repo(), { ...info(), unavailable: "noToken" }), null);
		assert.equal(nextStep(repo({ files: [{ ...staged, staged: null, untracked: true }] }), info("open")), null);
		assert.equal(nextStep(repo({ shared: true, ahead: 1, upstream: null }), info()), null);
	});
});
