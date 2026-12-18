import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	type ChoicesByProvider,
	currentStatus,
	findAccount,
	keepAccount,
	providerInModelId,
	runningLimits,
	splitModelCommand,
} from "../src/account-choices";
import type { AccountChoice, AccountLimit } from "../src/types/account";

function choice(slug: string, label: string): AccountChoice {
	return { id: `acc_${slug}`, slug, label, status: "ready", limits: [] };
}

function limit(kind: AccountLimit["kind"], until: number): AccountLimit {
	return { kind, until, resetKnown: true, message: "" };
}

const choices: ChoicesByProvider = {
	"kimi-code": { automatic: "rotate", accounts: [choice("work", "Work plan"), choice("home", "Home")] },
};

describe("account status", () => {
	test("a limit that ended no longer counts", () => {
		const account = { status: "limited" as const, limits: [limit("quota_5h", 100), limit("quota_weekly", 300)] };
		assert.equal(currentStatus(account, 200), "limited");
		assert.equal(currentStatus(account, 400), "ready");
		assert.deepEqual(
			runningLimits(account.limits, 50).map((entry) => entry.kind),
			["quota_weekly", "quota_5h"],
		);
	});
	test("limits do not change another status", () => {
		assert.equal(currentStatus({ status: "locked", limits: [limit("auth", 10)] }, 400), "locked");
		assert.equal(currentStatus({ status: "limited" }, 400), "limited");
	});
});

describe("finding an account", () => {
	test("takes an id or a slug", () => {
		assert.equal(findAccount(choices["kimi-code"], "acc_work")?.slug, "work");
		assert.equal(findAccount(choices["kimi-code"], "home")?.id, "acc_home");
		assert.equal(findAccount(choices["kimi-code"], "gone"), null);
		assert.equal(findAccount(undefined, "home"), null);
	});
	test("a model id names its provider before ::", () => {
		assert.equal(providerInModelId("kimi-code::k3"), "kimi-code");
		assert.equal(providerInModelId("k3"), null);
		assert.equal(providerInModelId("::k3"), null);
	});
});

describe("keepAccount", () => {
	const keep = (from: string | null, to: string | null, account = "work") =>
		keepAccount({ account, from, to, choices });
	test("keeps the account on the same provider", () => {
		assert.equal(keep("kimi-code", "kimi-code"), "work");
	});
	test("goes back to Automatic on another provider", () => {
		assert.equal(keep("kimi-code", "zai-code"), "");
		assert.equal(keep("zai-code", "kimi-code", "gone"), "");
	});
	test("with an unknown previous provider, keeps only an account the new one has", () => {
		assert.equal(keep(null, "kimi-code"), "work");
		assert.equal(keep(null, "zai-code"), "");
	});
	test("a half-typed model changes nothing", () => {
		assert.equal(keep("kimi-code", null), "work");
	});
});

describe("splitModelCommand", () => {
	const split = (args: string) => splitModelCommand(args, choices);
	test("reads the account after a full model id, known or not", () => {
		assert.deepEqual(split("kimi-code::k3 work"), { model: "kimi-code::k3", account: "work" });
		assert.deepEqual(split("kimi-code::k3  Work plan"), { model: "kimi-code::k3", account: "Work plan" });
		assert.deepEqual(split("kimi-code::k3 nobody"), { model: "kimi-code::k3", account: "nobody" });
	});
	test("reads a known account after a short name", () => {
		assert.deepEqual(split("k3 work plan"), { model: "k3", account: "work plan" });
		assert.deepEqual(split("k3 auto-account"), { model: "k3", account: "auto-account" });
	});
	test("leaves a model name with spaces whole", () => {
		assert.deepEqual(split("kimi k3 turbo"), { model: "kimi k3 turbo", account: null });
	});
	test("auto-account alone has no model", () => {
		assert.deepEqual(split(" auto-account "), { model: "", account: "auto-account" });
		assert.deepEqual(split("k3"), { model: "k3", account: null });
	});
});
