import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";
import type { ModelInfo } from "../src/types";

// What the store and the modules it loads touch.
Object.assign(globalThis, {
	window: globalThis,
	document: { addEventListener() {} },
	localStorage: { getItem: () => null, setItem() {} },
});

const FROM_PAGE = [{ id: "page::alpha", displayName: "Alpha", provider: "page" }] as ModelInfo[];
const FROM_CALL = [{ id: "call::beta", displayName: "Beta", provider: "call" }] as ModelInfo[];

// The list comes with the page and by a call that waits for the socket: either can be first.
describe("the model list at the first load", () => {
	let modelStore: typeof import("../src/stores/model-store").modelStore;
	let state: typeof import("../src/state");
	let ids: string[] = [];

	before(async () => {
		({ modelStore } = await import("../src/stores/model-store"));
		state = await import("../src/state");
		const send = (text: string) => ids.push((JSON.parse(text) as { id: string }).id);
		state.setWs({ readyState: WebSocket.OPEN, send } as unknown as WebSocket);
	});
	beforeEach(() => {
		ids = [];
		modelStore.models.value = [];
		modelStore.loaded.value = false;
	});

	test("the answer replaces the list of the page", async () => {
		const fetched = modelStore.fetch();
		modelStore.seed(FROM_PAGE);
		assert.deepEqual(modelStore.models.value, FROM_PAGE);
		state.pending[ids[0]]({ ok: true, payload: FROM_CALL });
		assert.equal(await fetched, true);
		assert.deepEqual(modelStore.models.value, FROM_CALL);
		assert.equal(modelStore.selectedModelId.value, "call::beta");
	});

	test("the list of the page does not replace the answer", async () => {
		const fetched = modelStore.fetch();
		state.pending[ids[0]]({ ok: true, payload: FROM_CALL });
		await fetched;
		modelStore.seed(FROM_PAGE);
		assert.deepEqual(modelStore.models.value, FROM_CALL);
	});

	test("the list of the page stays when the call fails", async () => {
		const fetched = modelStore.fetch();
		modelStore.seed(FROM_PAGE);
		state.pending[ids[0]]({ ok: false, error: { code: "TIMEOUT", message: "late" } });
		assert.equal(await fetched, false);
		assert.deepEqual(modelStore.models.value, FROM_PAGE);
	});
});
