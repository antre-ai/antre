import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

// What `i18n.ts` touches when it loads.
Object.assign(globalThis, {
	window: globalThis,
	document: { addEventListener() {}, documentElement: {} },
	localStorage: { getItem: (key: string) => (key === "antre-locale" ? "en" : null), setItem() {} },
});

describe("the reason of a refusal", () => {
	let refusal: typeof import("../src/refusal");

	before(async () => {
		refusal = await import("../src/refusal");
		await (await import("../src/i18n")).init();
	});

	test("a code whose text says why shows it", () => {
		const text = refusal.codeText("TERMINAL_DISABLED");
		assert.notEqual(text, "");
		assert.equal(refusal.answerReason({ code: "TERMINAL_DISABLED", error: "terminal is disabled" }), text);
		assert.equal(refusal.reasonOf({ code: "TERMINAL_DISABLED", message: text, serverMessage: "off" }), text);
	});

	test("a code whose text only says that it failed leaves the word to the server", () => {
		assert.notEqual(refusal.codeText("ENV_SET_FAILED"), "");
		assert.equal(refusal.answerReason({ code: "ENV_SET_FAILED", error: "the disk is full" }), "the disk is full");
		const answer = { code: "INTERNAL", message: refusal.codeText("INTERNAL"), serverMessage: "the disk is full" };
		assert.equal(refusal.reasonOf(answer), "the disk is full");
		assert.equal(refusal.reasonOf({ ...answer, serverMessage: undefined }), answer.message);
	});

	test("a code without a text shows the sentence of the server, not the name of the key", () => {
		assert.equal(refusal.answerReason({ code: "save_failed", error: "Permission denied" }), "Permission denied");
		assert.equal(refusal.answerReason({ code: "save_failed" }, "It failed."), "It failed.");
		assert.equal(refusal.codeText("NO_SUCH_CODE"), "");
	});

	test("the locked vault, which has no code, is said in words", () => {
		const text = refusal.answerReason({ error: "vault is sealed" });
		assert.equal(text, "The vault is locked. Unlock it first.");
	});

	test("a server that does not answer is not said in the words of the browser", async (context) => {
		context.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
		const caught = await refusal.fetchOrThrow("/api/env").catch((cause: unknown) => cause);
		assert.match(refusal.reasonOf(caught), /^Antre does not answer/);
	});

	test("a feature left out of this version is not a refusal", async (context) => {
		const answer = { status: 200, body: "", type: "application/json" };
		context.mock.method(globalThis, "fetch", async () => {
			return new Response(answer.body, { status: answer.status, headers: { "content-type": answer.type } });
		});
		const ask = () => refusal.fetchOptional("/api/push/status").catch((cause: unknown) => refusal.reasonOf(cause));

		Object.assign(answer, { status: 404, body: "", type: "text/plain" });
		assert.equal(await ask(), "notBuilt");
		Object.assign(answer, { status: 200, body: "<!doctype html>", type: "text/html" });
		assert.equal(await ask(), "notBuilt");
		Object.assign(answer, { status: 502, body: "Bad gateway", type: "text/html" });
		assert.equal(await ask(), "Antre does not answer. Check that it is running.");
		Object.assign(answer, { status: 500, body: '{"error":"the disk is full"}', type: "application/json" });
		assert.equal(await ask(), "the disk is full");
		Object.assign(answer, { status: 200, body: '{"enabled":true}', type: "application/json" });
		assert.deepEqual(await ask(), { enabled: true });
	});

	test("a fault of the page is not said to be a server that does not answer", () => {
		const fault = new TypeError("Cannot read properties of undefined (reading 'count')");
		assert.equal(refusal.reasonOf(fault), fault.message);
	});

	test("the failed codes leave the word to the server, but the one that says where to look", () => {
		const text = refusal.codeText("FILES_STORAGE_FAILED");
		assert.match(text, /logs/);
		assert.equal(refusal.answerReason({ code: "FILES_STORAGE_FAILED", error: "file storage failed" }), text);
	});

	test("the drawing of a mistake in a TOML file gives way to its line and its reason", () => {
		const drawing = "TOML parse error at line 2, column 8\n  |\n2 | port = x\n  |        ^\ninvalid integer\n";
		assert.equal(refusal.reasonOf(drawing), "TOML parse error at line 2, column 8: invalid integer");
		assert.equal(
			refusal.reasonOf(`hooks.toml: ${drawing}expected a number`),
			"hooks.toml: TOML parse error at line 2, column 8: invalid integer\nexpected a number",
		);
	});

	test("the mark under a mistake in a cron expression gives way to the reason", () => {
		const drawing = "invalid cron expression '61 * * * *': 0 61 * * * * *\n  ^\nMinutes must be less than 59.";
		const line = "invalid cron expression '61 * * * *': 0 61 * * * * *: Minutes must be less than 59.";
		assert.equal(refusal.reasonOf(drawing), line);
	});

	test("the other answers of several lines are whole", () => {
		const hook = "husky - pre-commit hook\nsrc/app.ts: 'total' is not defined\n\nhusky - exited with code 1";
		assert.equal(refusal.reasonOf(new Error(`${hook}\n`)), hook);
	});

	test("a line repeated in a row is said once", () => {
		const lookup = "getaddrinfo box: nodename nor servname provided, or not known";
		assert.equal(refusal.reasonOf([lookup, lookup, lookup].join("\n")), lookup);
		const mixed = [lookup, "box: no route", lookup].join("\n");
		assert.equal(refusal.reasonOf(mixed), mixed);
	});

	test("a call that failed without a word still has a reason", () => {
		assert.notEqual(refusal.reasonOf(undefined), "");
		assert.equal(refusal.reasonOf("", "It failed."), "It failed.");
		assert.equal(refusal.answerReason(null, "It failed."), "It failed.");
	});

	test("the reason follows what could not be done", () => {
		assert.equal(refusal.withReason("Could not save.", "the disk is full"), "Could not save: the disk is full");
		assert.equal(refusal.withReason("Could not save.", undefined), "Could not save.");
	});

	test("an answer over HTTP gives its reason, as JSON or as a sentence", async () => {
		const reason = (body: string, status = 500) => refusal.responseReason(new Response(body, { status }));
		assert.equal(await reason('{"code":"ENV_SET_FAILED","error":"the disk is full"}'), "the disk is full");
		assert.equal(await reason("not allowed here"), "not allowed here");
		assert.equal(await reason("", 404), "HTTP 404");
	});

	test("the page of a proxy is no reason: its status says what it can", async () => {
		const page = (status: number, fallback?: string) =>
			refusal.responseReason(
				new Response("<html><head><title>nginx</title></head></html>", {
					status,
					headers: { "content-type": "text/html; charset=utf-8" },
				}),
				fallback,
			);
		assert.equal(await page(413), refusal.codeText("PAYLOAD_TOO_LARGE"));
		for (const status of [502, 503, 504]) assert.match(await page(status), /^Antre does not answer/);
		assert.equal(await page(500), "HTTP 500");
		assert.equal(await page(502, "It failed."), "It failed.");
	});
});
