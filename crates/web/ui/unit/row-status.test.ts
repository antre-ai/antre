import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import "./browser-globals";
import { init } from "../src/i18n";
import { branchFacts, failureReason, prTone, rowSlot, slotKinds, toolText } from "../src/sessions/row-status";
import type { RowPullRequest } from "../src/stores/session-row-store";

// What `i18n.ts` touches when it loads its words.
Object.assign(globalThis, { document: { addEventListener() {}, querySelectorAll: () => [], documentElement: {} } });

before(() => init());

const pr = (fields: Partial<RowPullRequest>): RowPullRequest => ({
	number: 1,
	url: "u",
	state: "open",
	ci: null,
	review: null,
	comments: 0,
	...fields,
});

describe("rowSlot", () => {
	const idle = { awaitingApproval: false, running: false, error: null, unread: false };
	test("an idle row has no slot", () => {
		assert.equal(rowSlot(idle), null);
	});
	test("an approval wins over everything", () => {
		assert.equal(rowSlot({ awaitingApproval: true, running: true, error: "x", unread: true }), "approval");
	});
	test("a new turn hides the last error", () => {
		assert.equal(rowSlot({ ...idle, running: true, error: "x" }), "running");
		assert.deepEqual(slotKinds({ ...idle, running: true, error: "x", unread: true }), ["running", "unread"]);
	});
	test("an error shows before unread replies", () => {
		assert.equal(rowSlot({ ...idle, error: "quota", unread: true }), "error");
		assert.equal(rowSlot({ ...idle, unread: true }), "unread");
	});
});

describe("prTone", () => {
	test("CI running or no checks yet is orange", () => {
		assert.equal(prTone(pr({ state: "draft", ci: "success", review: "approved" })), "running");
		assert.equal(prTone(pr({ ci: "pending" })), "running");
		assert.equal(prTone(pr({ ci: "success" })), "running");
	});
	test("green CI and an approval is ready", () => {
		assert.equal(prTone(pr({ ci: "success", review: "approved" })), "ready");
	});
	test("red CI or requested changes block it", () => {
		assert.equal(prTone(pr({ ci: "failure", review: "approved" })), "blocked");
		assert.equal(prTone(pr({ ci: "success", review: "changesRequested" })), "blocked");
	});
	test("ended pull requests", () => {
		assert.equal(prTone(pr({ state: "merged", ci: "failure" })), "merged");
		assert.equal(prTone(pr({ state: "closed" })), "closed");
	});
});

test("toolText says what runs in the words of its card", () => {
	assert.equal(toolText({ name: "exec", detail: "cargo test" }), "Run cargo test");
	assert.equal(toolText({ name: "Read", detail: "src/main.rs" }), "Read src/main.rs");
	assert.equal(toolText({ name: "memory_search", detail: "pizza" }), "Search the memory pizza");
	assert.equal(toolText({ name: "browser", detail: "screenshot" }), "Take a screenshot of the page");
	assert.equal(toolText({ name: "git_push", detail: "push" }), "Push the branch");
});

test("toolText keeps the name of a tool that has no words here", () => {
	assert.equal(toolText({ name: "mcp__github__list_issues", detail: "open" }), "Tool: mcp__github__list_issues \u00b7 open");
	assert.equal(toolText({ name: "browser", detail: "https://example.com" }), "Tool: browser \u00b7 https://example.com");
	assert.equal(toolText({ name: "constructor", detail: null }), "Tool: constructor");
});

test("failureReason knows the error that says nothing", () => {
	assert.equal(failureReason("Rate limited"), "Rate limited");
	assert.equal(failureReason("error"), "");
	assert.equal(failureReason(null), "");
});

test("branchFacts leaves the diff out when nothing changed", () => {
	const base = { name: "feat/x", added: 0, removed: 0, files: 0, commits: 0, unpushed: 0, pushed: false };
	assert.deepEqual(branchFacts(base), { name: "feat/x", diff: "", unpushed: 0 });
	assert.equal(branchFacts({ ...base, added: 412, removed: 380, unpushed: 3 }).diff, "+412 \u2212380");
});
