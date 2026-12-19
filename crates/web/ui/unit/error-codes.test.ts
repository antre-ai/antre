import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

// What `helpers.ts` and `i18n.ts` touch when they load.
Object.assign(globalThis, {
	window: globalThis,
	document: { addEventListener() {}, documentElement: {} },
	localStorage: { getItem: (key: string) => (key === "antre-locale" ? "en" : null), setItem() {} },
});

describe("the text of a refusal", () => {
	let helpers: typeof import("../src/helpers");

	before(async () => {
		helpers = await import("../src/helpers");
		await (await import("../src/i18n")).init();
	});

	test("a code without a text shows the sentence of the server, not the name of the key", () => {
		const refusal = { code: "save_failed", error: "Permission denied" };
		assert.equal(helpers.localizedApiErrorMessage(refusal, "It failed."), "Permission denied");
		assert.equal(helpers.localizedApiErrorMessage({ code: "save_failed" }, "It failed."), "It failed.");
		assert.equal(
			helpers.localizedRpcErrorMessage({ code: "NO_SUCH_CODE", message: "Permission denied" }),
			"Permission denied",
		);
	});

	test("a code with a text shows it", () => {
		const refusal = { code: "TERMINAL_DISABLED", error: "terminal is disabled" };
		assert.notEqual(helpers.localizedApiErrorMessage(refusal, ""), refusal.error);
	});

	test("the locked vault, which has no code, is said in words", () => {
		const text = helpers.localizedApiErrorMessage({ error: helpers.VAULT_SEALED }, "");
		assert.equal(text, "The encryption vault is locked. Unlock it first.");
	});
});
