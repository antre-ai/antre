import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { branchFacts, childCounts, prTone, rowSlot, slotKinds, toolText } from "../src/sessions/row-status";
import type { RowPullRequest } from "../src/stores/session-row-store";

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

test("toolText joins the tool and what it acts on", () => {
	assert.equal(toolText({ name: "exec", detail: "cargo test" }), "exec \u00b7 cargo test");
	assert.equal(toolText({ name: "memory_list", detail: null }), "memory_list");
	assert.equal(toolText(null), "");
});

test("branchFacts leaves the diff out when nothing changed", () => {
	const base = { name: "feat/x", added: 0, removed: 0, files: 0, commits: 0, unpushed: 0, pushed: false };
	assert.deepEqual(branchFacts(base), { name: "feat/x", diff: "", unpushed: 0 });
	assert.equal(branchFacts({ ...base, added: 412, removed: 380, unpushed: 3 }).diff, "+412 \u2212380");
});

test("childCounts counts running sub-sessions", () => {
	assert.deepEqual(
		childCounts([1, 2, 3], (n) => n !== 2),
		{ total: 3, running: 2 },
	);
});
