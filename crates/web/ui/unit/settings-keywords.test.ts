import assert from "node:assert/strict";
import { describe, test } from "node:test";
import settings from "../src/locales/en/settings";
import { textsMatch } from "../src/text-search";

const names: Record<string, string> = settings.nav.items;
const keywords: Record<string, string> = settings.nav.keywords;

/** The search looks for what is typed inside these texts: "statistics" does not hold "stats". */
const EVERYDAY_WORDS: Record<string, string[]> = {
	providers: ["llm", "llms", "model", "api key"],
	monitoring: ["stats", "statistics", "dashboard", "cost"],
	voice: ["transcribe", "transcription", "speech"],
	skills: ["tool", "ability"],
	security: ["password", "passkey", "login", "auth"],
	crons: ["schedule", "job", "timer"],
	environment: ["env", "variable", "secret"],
	"remote-access": ["tailscale", "tunnel"],
	sandboxes: ["container", "docker"],
	appearance: ["theme", "dark"],
};

describe("keywords of the settings", () => {
	for (const [section, words] of Object.entries(EVERYDAY_WORDS)) {
		test(`${section} is found by ${words.join(", ")}`, () => {
			for (const word of words) assert.ok(textsMatch(word, [names[section], keywords[section]]), word);
		});
	}
	test("every section has some", () => {
		assert.deepEqual(Object.keys(keywords).sort(), Object.keys(names).sort());
	});
});
