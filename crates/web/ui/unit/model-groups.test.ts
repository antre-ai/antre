import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { groupModels } from "../src/model-groups";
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

const models = [
	model("anthropic::claude-opus", "anthropic", { preferred: true }),
	model("openai::gpt-5", "openai"),
	model("anthropic::claude-haiku", "anthropic"),
	model("openai::gpt-5-mini", "openai", { unsupported: true }),
	model("openai::gpt-5-star", "openai", { preferred: true }),
];

describe("groupModels", () => {
	test("pins starred models once and keeps provider order", () => {
		const { starred, groups } = groupModels(models);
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

	test("hidden models are left out", () => {
		const { groups } = groupModels(models, (m) => m.provider === "openai");
		assert.deepEqual(
			groups.map((g) => g.provider),
			["anthropic"],
		);
	});
});
