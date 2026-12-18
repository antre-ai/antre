import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatPageTitle } from "../src/branding";

describe("formatPageTitle", () => {
	const session = { title: "RE Vanguard", agent: "CyberAntre" };
	test("names the session, its agent, then the app", () => {
		assert.equal(formatPageTitle({ session }), "RE Vanguard \u00b7 CyberAntre \u2014 Antre");
	});
	test("is the app alone without a session", () => {
		assert.equal(formatPageTitle({}), "Antre");
		assert.equal(formatPageTitle({ session: null, branch: null, unread: 0 }), "Antre");
	});
	test("puts the unread count before the branch", () => {
		assert.equal(
			formatPageTitle({ session, branch: "feat/x", unread: 3 }),
			"(3) [feat/x] RE Vanguard \u00b7 CyberAntre \u2014 Antre",
		);
	});
});
