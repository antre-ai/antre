import assert from "node:assert/strict";
import { test } from "node:test";
import { withLiveRows } from "../src/pages/chat/transcript/live-rows";
import type { AssistantItem, NoticeItem, ToolItem, TranscriptItem, UserItem } from "../src/pages/chat/transcript/model";

function user(id: string, text: string, fields: Partial<UserItem> = {}): UserItem {
	return { kind: "user", id, text, images: [], documents: [], ...fields };
}

function reply(id: string, text: string, fields: Partial<AssistantItem> = {}): AssistantItem {
	return { kind: "assistant", id, text, reasoning: "", streaming: false, final: true, ...fields };
}

function tool(id: string, toolCallId: string, fields: Partial<ToolItem> = {}): ToolItem {
	return { kind: "tool", id, toolCallId, name: "exec", args: {}, status: "ok", ...fields };
}

function notice(id: string, text: string): NoticeItem {
	return { kind: "notice", id, level: "system", text };
}

const HISTORY: TranscriptItem[] = [
	user("h-user-0", "ok", { historyIndex: 0, seq: 1 }),
	reply("h-assistant-1", "Done.", { historyIndex: 1, runId: "run-1" }),
];

function ids(items: TranscriptItem[]): string[] {
	return items.map((item) => item.id);
}

test("rows that arrived before the history follow it", () => {
	const card: TranscriptItem = { kind: "dom", id: "dom-1", node: {} as HTMLElement };
	const rows = withLiveRows(HISTORY, [card, notice("notice-2", "Loop started")]);
	assert.deepEqual(ids(rows), ["h-user-0", "h-assistant-1", "dom-1", "notice-2"]);
});

test("a live row the history holds is drawn once, under its live id", () => {
	const shown = [
		tool("tool-run-2-a", "a", { runId: "run-2", startedAt: 5, status: "running" }),
		reply("assistant-3", "Found it.", { historyIndex: 3, runId: "run-2", reasoning: "Looking", reasoningMs: 900 }),
	];
	const saved = [
		...HISTORY,
		tool("h-tool-2", "a", { historyIndex: 2 }),
		reply("h-assistant-3", "Found it.", { historyIndex: 3 }),
	];
	const rows = withLiveRows(saved, shown);
	assert.deepEqual(ids(rows), ["h-user-0", "h-assistant-1", "tool-run-2-a", "assistant-3"]);
	assert.deepEqual(rows[2], tool("tool-run-2-a", "a", { runId: "run-2", startedAt: 5, status: "ok", historyIndex: 2 }));
	assert.equal((rows[3] as AssistantItem).reasoning, "Looking");
	assert.equal((rows[3] as AssistantItem).reasoningMs, 900);
});

test("a live row keeps its place when older messages arrive above", () => {
	const shown = [...HISTORY, notice("notice-1", "Model changed"), user("user-2", "next", { seq: 2 })];
	const saved = [
		user("h-user-a", "older", { historyIndex: 10 }),
		...HISTORY,
		user("h-user-2", "next", { historyIndex: 2, seq: 2 }),
	];
	assert.deepEqual(ids(withLiveRows(saved, shown)), ["h-user-a", "h-user-0", "h-assistant-1", "notice-1", "user-2"]);
});

test("a message that repeats an older one is not taken for it", () => {
	assert.deepEqual(ids(withLiveRows(HISTORY, [user("user-5", "ok", { seq: 2 })])), [
		"h-user-0",
		"h-assistant-1",
		"user-5",
	]);
	assert.deepEqual(ids(withLiveRows(HISTORY, [reply("assistant-5", "Done.", { runId: "run-2" })])), [
		"h-user-0",
		"h-assistant-1",
		"assistant-5",
	]);
});

test("a sent command is recognised by its number when its text was rewritten", () => {
	const saved = [...HISTORY, user("h-user-2", "/sh ls", { historyIndex: 2, seq: 2 })];
	assert.deepEqual(ids(withLiveRows(saved, [user("user-5", "ls", { seq: 2 })])), [
		"h-user-0",
		"h-assistant-1",
		"user-5",
	]);
});

test("a reply still being written stays, until the history holds its end", () => {
	const growing = reply("assistant-7", "Let me", { runId: "run-2", streaming: true, final: false });
	assert.deepEqual(ids(withLiveRows(HISTORY, [growing])), ["h-user-0", "h-assistant-1", "assistant-7"]);
	const saved = [...HISTORY, reply("h-assistant-2", "Let me look.", { historyIndex: 2, runId: "run-2" })];
	const rows = withLiveRows(saved, [growing]);
	assert.deepEqual(ids(rows), ["h-user-0", "h-assistant-1", "assistant-7"]);
	assert.equal((rows[2] as AssistantItem).text, "Let me look.");
	assert.equal((rows[2] as AssistantItem).streaming, false);
});

test("rows of an earlier history that the new one lacks go away, the thinking line stays last", () => {
	const thinking: TranscriptItem = { kind: "thinking", id: "thinkingIndicator", text: "Hmm" };
	const rows = withLiveRows(HISTORY, [
		reply("h-assistant-9", "gone", { historyIndex: 9 }),
		thinking,
		notice("notice-3", "x"),
	]);
	assert.deepEqual(ids(rows), ["h-user-0", "h-assistant-1", "notice-3", "thinkingIndicator"]);
});
