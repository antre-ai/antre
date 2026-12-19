import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { textsMatch } from "../src/text-search";

describe("textsMatch", () => {
	test("does not mind case, accents and the kind of apostrophe", () => {
		assert.ok(textsMatch("REUNION", ["Préparer la réunion du comité"]));
		assert.ok(textsMatch("Thème", ["theme"]));
		assert.ok(textsMatch("d'api", ["Clé d’API"]));
	});
	test("wants every word, in any order and in any of the texts", () => {
		assert.ok(textsMatch("comité réunion", ["Préparer la réunion du comité"]));
		assert.ok(textsMatch("sandbox docker", ["Sandboxes", "docker, container"]));
		assert.equal(textsMatch("réunion budget", ["Préparer la réunion du comité"]), false);
	});
	test("does not join the end of a text with the beginning of the next", () => {
		assert.equal(textsMatch("toolog", ["tool", "log"]), false);
	});
	test("leaves missing texts out and takes an empty query for all", () => {
		assert.equal(textsMatch("undefined", [undefined, null, "main"]), false);
		assert.ok(textsMatch("  ", ["main"]));
		assert.ok(textsMatch("", []));
	});
	test("finds Chinese names", () => {
		assert.ok(textsMatch("主题", ["外观", "主题, 深色"]));
	});
});
