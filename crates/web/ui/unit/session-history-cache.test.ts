import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import {
	clearSessionHistory,
	getSessionHistory,
	pinSessionHistory,
	replaceSessionHistory,
} from "../src/stores/session-history-cache";
import type { HistoryMessage } from "../src/types";

// About 4 MB: twice a session's budget, a third of the cache's.
function bulkyThread(count = 400, size = 10_000): HistoryMessage[] {
	return Array.from({ length: count }, (_, index) => ({
		role: index % 2 === 0 ? "user" : "assistant",
		content: `${index} ${"x".repeat(size)}`,
		historyIndex: index,
	}));
}

const firstIndex = (key: string): number | undefined => getSessionHistory(key)?.[0]?.historyIndex;

describe("session history cache budgets", () => {
	beforeEach(() => {
		pinSessionHistory(null);
		clearSessionHistory();
	});

	test("a session in the background is trimmed from its oldest messages", () => {
		replaceSessionHistory("other", bulkyThread());
		assert.ok((firstIndex("other") ?? 0) > 0);
	});

	test("the session on screen keeps the pages scrolled back to", () => {
		pinSessionHistory("main");
		replaceSessionHistory("main", bulkyThread());
		assert.equal(firstIndex("main"), 0);
		assert.equal(getSessionHistory("main")?.length, 400);

		pinSessionHistory("other");
		assert.ok((firstIndex("main") ?? 0) > 0, "leaving it puts it back under the budget");
	});

	test("the cache drops other sessions before the one on screen", () => {
		pinSessionHistory("main");
		replaceSessionHistory("main", bulkyThread(1300));
		replaceSessionHistory("other", bulkyThread(100));
		assert.equal(firstIndex("main"), 0);
		assert.equal(getSessionHistory("other"), null);
	});
});
