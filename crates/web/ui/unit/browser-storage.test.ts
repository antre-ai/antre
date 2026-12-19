import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { readStored, writeStored } from "../src/browser-storage";

function useStorage(get: () => Storage): void {
	Object.defineProperty(globalThis, "localStorage", { configurable: true, get });
}

describe("browser storage", () => {
	afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

	test("keeps values in the browser", () => {
		const values = new Map<string, string>();
		useStorage(
			() =>
				({
					getItem: (key: string) => values.get(key) ?? null,
					setItem: (key: string, value: string) => values.set(key, value),
				}) as unknown as Storage,
		);
		assert.equal(readStored("theme"), null);
		writeStored("theme", "dark");
		assert.equal(readStored("theme"), "dark");
		assert.equal(values.get("theme"), "dark");
	});

	test("keeps values for the page when the browser refuses", () => {
		useStorage(() => {
			throw new Error("The operation is insecure.");
		});
		assert.equal(readStored("language"), null);
		writeStored("language", "fr");
		assert.equal(readStored("language"), "fr");
	});
});
