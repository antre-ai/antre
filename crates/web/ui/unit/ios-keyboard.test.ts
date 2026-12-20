import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isIos, keyboardCover } from "../src/ios-keyboard";

describe("keyboardCover", () => {
	test("a keyboard covers the bottom of the page", () => {
		assert.equal(keyboardCover(874, 538), 336);
	});

	test("the browser's own bars are not a keyboard", () => {
		assert.equal(keyboardCover(874, 874), 0);
		assert.equal(keyboardCover(874, 810), 0);
	});
});

describe("isIos", () => {
	test("the app says which system it runs on", () => {
		assert.equal(isIos("ios", "Mozilla/5.0 (Macintosh)", 0), true);
		assert.equal(isIos("android", "Mozilla/5.0 (iPhone)", 5), false);
	});

	test("in a browser, an iPhone or an iPad, which says it is a Mac", () => {
		assert.equal(isIos(undefined, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5), true);
		assert.equal(isIos(undefined, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), true);
		assert.equal(isIos(undefined, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), false);
		assert.equal(isIos(undefined, "Mozilla/5.0 (Linux; Android 15)", 5), false);
	});
});
