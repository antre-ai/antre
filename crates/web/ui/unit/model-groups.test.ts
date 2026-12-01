import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { COLLAPSE_AT, groupModels, isGroupOpen } from "../src/model-groups";
import type { ModelInfo } from "../src/types/model";

function model(id: string, provider: string, extra: Partial<ModelInfo> = {}): ModelInfo {
	return {
		id,
		provider,
		displayName: id.split("::")[1] || id,
		supportsTools: true,
		supportsVision: false,
		supportsReasoning: false,
		preferred: false,
		recommended: false,
		unsupported: false,
		...extra,
	};
}

const names: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI" };
const providerName = (provider: string) => names[provider] || provider;

const models = [
	model("anthropic::claude-opus", "anthropic", { preferred: true }),
	model("openai::gpt-5", "openai"),
	model("anthropic::claude-haiku", "anthropic"),
	model("openai::gpt-5-mini", "openai", { unsupported: true }),
	model("openai::gpt-5-star", "openai", { preferred: true }),
];

describe("groupModels", () => {
	test("pins starred models once and keeps provider order", () => {
		const { starred, groups } = groupModels(models, "", providerName);
		assert.deepEqual(
			starred.map((m) => m.id),
			["anthropic::claude-opus", "openai::gpt-5-star"],
		);
		assert.deepEqual(
			groups.map((g) => [g.provider, g.models.map((m) => m.id), g.unavailable]),
			[
				["openai", ["openai::gpt-5", "openai::gpt-5-mini"], 1],
				["anthropic", ["anthropic::claude-haiku"], 0],
			],
		);
	});

	test("search matches every word across name, id and provider name", () => {
		const { starred, groups } = groupModels(models, "OpenAI mini", providerName);
		assert.equal(starred.length, 0);
		assert.deepEqual(
			groups.flatMap((g) => g.models.map((m) => m.id)),
			["openai::gpt-5-mini"],
		);
		assert.equal(groupModels(models, "nothing-like-this", providerName).groups.length, 0);
	});

	test("hidden models are left out", () => {
		const { groups } = groupModels(models, "", providerName, (m) => m.provider === "openai");
		assert.deepEqual(
			groups.map((g) => g.provider),
			["anthropic"],
		);
	});
});

describe("isGroupOpen", () => {
	const big = {
		provider: "openai",
		models: Array.from({ length: COLLAPSE_AT + 1 }, (_, i) => model(`openai::m${i}`, "openai")),
		unavailable: 0,
	};
	const small = { provider: "anthropic", models: [model("anthropic::a", "anthropic")], unavailable: 0 };

	test("small sections are open, large ones collapsed", () => {
		assert.equal(isGroupOpen(small, "", ""), true);
		assert.equal(isGroupOpen(big, "", ""), false);
	});

	test("searching, holding the current model or a user toggle opens a large section", () => {
		assert.equal(isGroupOpen(big, "m3", ""), true);
		assert.equal(isGroupOpen(big, "", "openai::m2"), true);
		assert.equal(isGroupOpen(big, "", "", true), true);
		assert.equal(isGroupOpen(small, "", "", false), false);
	});
});
