import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as history from "../src/sessions/history-pages";
import type { HistoryMessage } from "../src/types";

function turn(index: number, content = `m${index}`): HistoryMessage {
	return { role: index % 2 === 0 ? "user" : "assistant", content, historyIndex: index, created_at: 1000 + index };
}

function turns(from: number, to: number): HistoryMessage[] {
	return Array.from({ length: to - from }, (_, offset) => turn(from + offset));
}

describe("history paging after a session switch", () => {
	test("a tail that does not start the thread has an older page", () => {
		const paging = history.pagingFromLoadedHistory({}, turns(85, 120));
		assert.equal(paging.hasMore, true);
		assert.equal(paging.nextCursor, 85);
	});

	test("a history from the first message has none", () => {
		const paging = history.pagingFromLoadedHistory({ hasMore: true, nextCursor: 40 }, turns(0, 10));
		assert.equal(paging.hasMore, false);
		assert.equal(paging.nextCursor, undefined);
		assert.equal(history.pagingFromLoadedHistory({}, []).hasMore, false);
	});

	test("the newest page keeps the older pages the cache continues", () => {
		const cached = turns(0, 300);
		const merged = history.withCachedOlderHistory(turns(169, 310), cached);
		assert.equal(merged.length, 310);
		assert.deepEqual(
			merged.map((message) => message.historyIndex),
			Array.from({ length: 310 }, (_, index) => index),
		);
		assert.equal(history.pagingFromLoadedHistory({}, merged).hasMore, false);
	});

	test("the server's copy wins where both hold a message", () => {
		const cached = [...turns(0, 200), turn(200, "stale")];
		const server = [...turns(150, 200), turn(200, "fresh")];
		server[0] = turn(150);
		const merged = history.withCachedOlderHistory(server, cached);
		assert.equal(merged.at(-1)?.content, "fresh");
		assert.equal(merged.length, 201);
	});

	test("a rewritten transcript drops the cached pages", () => {
		const cached = turns(0, 300);
		const server = [turn(169, "renumbered"), ...turns(170, 200)];
		assert.equal(history.withCachedOlderHistory(server, cached), server);
		assert.equal(history.withCachedOlderHistory(turns(169, 200), turns(180, 300)).length, 31);
	});

	test("a page from the first message needs nothing from the cache", () => {
		const server = turns(0, 20);
		assert.equal(history.withCachedOlderHistory(server, turns(0, 50)), server);
	});
});
