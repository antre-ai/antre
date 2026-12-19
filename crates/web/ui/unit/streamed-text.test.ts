import assert from "node:assert/strict";
import { test } from "node:test";
import { textBefore } from "../src/pages/chat/transcript/streamed-text";

const KNOWN = "Once upon a time there was a keeper";

test("what was said before the first live piece is returned, once", () => {
	assert.equal(textBefore(KNOWN, " there was a keeper of a lighthouse."), "Once upon a time");
	assert.equal(textBefore(KNOWN, "there was a keeper of a lighthouse."), "Once upon a time ");
});

test("live pieces that start where the server was follow the whole text", () => {
	assert.equal(textBefore(KNOWN, " of a lighthouse."), KNOWN);
	assert.equal(textBefore(KNOWN, ""), KNOWN);
});

test("nothing is missing when the reply was followed from its start", () => {
	assert.equal(textBefore("Once upon", "Once upon a time"), "");
	assert.equal(textBefore("", "Once upon"), "");
});

test("the blank lines between two steps of a run do not hide what they share", () => {
	assert.equal(textBefore("I look.\n\nIt is there.", "It is there. I fix it."), "I look.\n\n");
});

test("a server one piece ahead of the page does not make the reply start twice", () => {
	assert.equal(textBefore("I look at the list.\n\nIt is there.", "I look at the list.It is"), "");
	assert.equal(textBefore(`${KNOWN} of a lighthouse`, "there was a keeper of a"), "Once upon a time ");
});

test("a short piece that was already said once does not cut the reply", () => {
	assert.equal(textBefore("the cat and", " the"), "the cat and");
});
