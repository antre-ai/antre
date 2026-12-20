import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clamp, gestureInput, keyInput, wheelInput } from "../src/pages/chat/panes/devices/input";

const key = (value: string, modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean }> = {}) => ({
	key: value,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	...modifiers,
});

describe("keyInput", () => {
	test("printable keys type text, named keys map per mode", () => {
		assert.deepEqual(keyInput("touch", key("a")), { type: "text", text: "a" });
		assert.deepEqual(keyInput("touch", key("Escape")), { type: "key", key: "back" });
		assert.deepEqual(keyInput("pointer", key("Escape")), { type: "key", key: "escape" });
		assert.deepEqual(keyInput("pointer", key("ArrowUp")), { type: "key", key: "up" });
		assert.equal(keyInput("touch", key("ArrowUp")), null);
	});

	test("shortcuts stay with the browser", () => {
		assert.equal(keyInput("pointer", key("c", { metaKey: true })), null);
		assert.equal(keyInput("touch", key("v", { ctrlKey: true })), null);
		assert.equal(keyInput("touch", key("Shift")), null);
	});
});

describe("gestureInput", () => {
	test("a short press is a tap or a click", () => {
		assert.deepEqual(gestureInput("touch", { x: 0.5, y: 0.5 }, { x: 0.505, y: 0.5 }, 80), {
			type: "tap",
			x: 0.505,
			y: 0.5,
		});
		assert.deepEqual(gestureInput("pointer", { x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }, 80, 2), {
			type: "click",
			x: 0.2,
			y: 0.2,
			button: "right",
		});
	});

	test("a move is a swipe with a bounded duration, or a drag", () => {
		assert.deepEqual(gestureInput("touch", { x: 0.5, y: 0.8 }, { x: 0.5, y: 0.2 }, 10_000), {
			type: "swipe",
			x1: 0.5,
			y1: 0.8,
			x2: 0.5,
			y2: 0.2,
			duration_ms: 2000,
		});
		assert.equal(gestureInput("touch", { x: 0, y: 0 }, { x: 1, y: 1 }, 5).duration_ms, 100);
		assert.equal(gestureInput("pointer", { x: 0, y: 0 }, { x: 0.5, y: 0 }, 5).type, "drag");
	});
});

describe("wheelInput and clamp", () => {
	test("scrolling down swipes up on touch screens and scrolls windows", () => {
		assert.deepEqual(wheelInput("touch", { x: 0.3, y: 0.9 }, 120), {
			type: "swipe",
			x1: 0.3,
			y1: 0.65,
			x2: 0.3,
			y2: 0.35,
			duration_ms: 250,
		});
		assert.deepEqual(wheelInput("pointer", { x: 0.3, y: 0.9 }, -4), { type: "scroll", x: 0.3, y: 0.9, dy: -3 });
	});

	test("clamp keeps fractions on screen", () => {
		assert.equal(clamp(-0.2), 0);
		assert.equal(clamp(1.4), 1);
		assert.equal(clamp(0.4), 0.4);
	});
});
