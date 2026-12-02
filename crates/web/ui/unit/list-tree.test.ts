import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { arrangeSessions, dateBucket } from "../src/sessions/list-tree";

// Wednesday 2026-12-02, 15:00 local time.
const NOW = new Date(2026, 11, 2, 15, 0).getTime();
const at = (day: number, hour = 12): number => new Date(2026, 11, day, hour).getTime();

interface Row {
	key: string;
	updatedAt: number;
	projectId: string;
	agent: string;
}

const row = (key: string, agent: string, projectId: string, updatedAt: number): Row => ({
	key,
	agent,
	projectId,
	updatedAt,
});

const arrange = (rows: Row[]) =>
	arrangeSessions(rows, {
		nowMs: NOW,
		agentOf: (session) => session.agent,
		agentOrder: (a, b) => a.localeCompare(b),
		projectOrder: (a, b) => a.localeCompare(b),
	});

describe("dateBucket", () => {
	test("splits on local midnights", () => {
		assert.equal(dateBucket(at(2, 0), NOW), "today");
		assert.equal(dateBucket(at(1, 23), NOW), "yesterday");
		assert.equal(dateBucket(at(1, 0), NOW), "yesterday");
		assert.equal(dateBucket(new Date(2026, 10, 1).getTime(), NOW), "older");
		assert.equal(dateBucket(new Date(2026, 10, 26, 0).getTime(), NOW), "week");
		assert.equal(dateBucket(new Date(2026, 10, 25, 23).getTime(), NOW), "older");
	});
});

describe("arrangeSessions", () => {
	test("one agent and no project leaves only date headings", () => {
		const arrangement = arrange([row("a", "main", "", at(2)), row("b", "main", "", at(1))]);
		assert.equal(arrangement.byAgent, false);
		assert.equal(arrangement.byProject, false);
		assert.deepEqual(
			arrangement.agents[0].projects[0].buckets.map((node) => [node.bucket, node.sessions.map((s) => s.key)]),
			[
				["today", ["a"]],
				["yesterday", ["b"]],
			],
		);
	});

	test("groups by agent, then project with the projectless last, then date", () => {
		const arrangement = arrange([
			row("a", "main", "", at(2)),
			row("b", "main", "web", at(2)),
			row("c", "coder", "api", at(1)),
			row("d", "main", "api", at(1)),
		]);
		assert.equal(arrangement.byAgent, true);
		assert.equal(arrangement.byProject, true);
		assert.deepEqual(
			arrangement.agents.map((agent) => [agent.id, agent.count, agent.projects.map((p) => p.id)]),
			[
				["coder", 1, ["api"]],
				["main", 3, ["api", "web", ""]],
			],
		);
	});

	test("keeps the given order inside a date heading", () => {
		const arrangement = arrange([row("new", "main", "", at(2, 14)), row("old", "main", "", at(2, 9))]);
		assert.deepEqual(
			arrangement.agents[0].projects[0].buckets[0].sessions.map((s) => s.key),
			["new", "old"],
		);
	});
});
