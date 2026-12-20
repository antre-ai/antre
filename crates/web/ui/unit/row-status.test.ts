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

/** The row of a call, as the server tells it. */
const running = (name: string, args: Record<string, unknown>, detail: string | null = null): string =>
	toolText({ name, detail, args });

test("toolText says what runs in the words of its card", () => {
	assert.equal(running("exec", { command: "cargo test" }, "cargo test"), "Run cargo test");
	assert.equal(running("Read", { file_path: "/home/me/app/src/main.rs" }), "Read \u2026/app/src/main.rs");
	assert.equal(running("memory_search", { query: "pizza" }), "Search the memory pizza");
	assert.equal(running("git_push", { action: "push" }, "push"), "Push the branch");
	assert.equal(running("task_list", { action: "create", subject: "Write the tests" }), "Task added Write the tests");
	assert.equal(running("design_create", { title: "Pricing" }), "Create a design Pricing");
});

test("toolText names the thing that the verb is about, whatever else the call has", () => {
	assert.equal(running("mcp_add", { name: "github", command: "npx" }, "npx"), "Add an MCP server github");
	assert.equal(running("Grep", { pattern: "TODO", path: "src" }, "src"), "Search the files TODO in src");
	assert.equal(
		running("cron", { action: "add", job: { name: "Morning report" } }, "add"),
		"Create a cron job Morning report",
	);
});

test("toolText knows what a tool with several actions does", () => {
	const url = "https://example.com";
	assert.equal(running("browser", { action: "navigate", url }, url), `Open a web page ${url}`);
	assert.equal(running("browser", { action: "screenshot" }, "screenshot"), "Take a screenshot of the page");
	assert.equal(
		running("process", { action: "start", command: "npm run dev" }, "npm run dev"),
		"Run in a terminal npm run dev",
	);
	assert.equal(running("home_assistant", { operation: "turn_on", entity_id: "light.desk" }), "Turn on light.desk");
});

test("toolText keeps the name of a tool that has no words here", () => {
	assert.equal(
		running("mcp__github__list_issues", { query: "open" }, "open"),
		"Tool: mcp__github__list_issues \u00b7 open",
	);
	assert.equal(running("browser", { action: "dance" }, "dance"), "Tool: browser \u00b7 dance");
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
