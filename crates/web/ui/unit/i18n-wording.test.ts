import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RULES, staleExceptions, translationProblems, wordingProblems } from "../../../../scripts/i18n-wording.mjs";

const broken = (locale: string, text: string, key = "chat:some.key"): string[] =>
	wordingProblems(locale, key, text).map(({ id }: { id: string }) => id);

/** For each rule, texts that break it and texts that look close to it. */
const CASES: Record<string, { wrong: [string, string][]; right: [string, string][] }> = {
	"french-space": {
		wrong: [
			["fr", "Supprimer la clé ?"],
			["fr", "Supprimer la clé?"],
			["fr", "<strong>Inviter :</strong> le bot"],
			["fr", "Session « {{name}}\u00a0» supprimée"],
			["fr", "Impossible d’enregistrer : {{error}}"],
		],
		right: [
			["fr", "Supprimer «\u00a0{{name}}\u00a0»\u00a0?"],
			["fr", "De 9:30 à 10:00, voir https://antre.dev/?a=b"],
			["en", "Delete the key?"],
		],
	},
	apostrophe: {
		wrong: [
			["fr", "L'agent"],
			["fr", "Le nom d'{{name}}"],
		],
		right: [
			["fr", "L’agent"],
			["fr", "Lancez <code>echo 'l'un'</code>"],
			["en", "It doesn't"],
		],
	},
	ellipsis: {
		wrong: [
			["en", "Saving..."],
			["zh", "正在保存……"],
		],
		right: [["en", "Saving…"]],
	},
	quotes: {
		wrong: [
			["en", 'Delete "{{name}}"?'],
			["fr", "Supprimer “{{name}}”\u00a0?"],
			["zh", "删除「{{name}}」？"],
			["zh-TW", "要刪除“{{name}}”嗎？"],
		],
		right: [
			["en", "Delete “{{name}}”?"],
			["zh-TW", "要刪除「{{name}}」嗎？"],
			["en", '<code>name = "x"</code>'],
		],
	},
	"chinese-signs": {
		wrong: [
			["zh", "删除会话?"],
			["zh-TW", "模型(預設)"],
		],
		right: [
			["zh", "删除会话？"],
			["zh", "使用 gpt-5 (preview)"],
		],
	},
	"chinese-space": {
		wrong: [["zh", "打开Slack"]],
		right: [
			["zh", "打开 Slack"],
			["zh", "{{time}}后重试"],
		],
	},
	arrow: {
		wrong: [
			["en", "Open Settings → Channels"],
			["en", "Open Settings > Channels"],
			["fr", "Paramètres -> Canaux"],
		],
		right: [
			["en", "Open Settings › Channels"],
			["en", "Usage: /btw <question>"],
			["en", "<strong>Settings</strong> opens"],
		],
	},
	symbol: {
		wrong: [
			["en", "+ Add a job"],
			["en", "Saved ✓"],
			["en", "Done 🎉"],
		],
		right: [
			["en", "C++ and 2 + 2"],
			["en", "© Antre™"],
		],
	},
	"step-number": { wrong: [["en", "1. Open the portal"]], right: [["en", "1.5 times faster"]] },
	count: {
		wrong: [
			["en", "{{count}} session(s)"],
			["fr", "{{count}} installé(s)"],
		],
		right: [["en", "Sessions (2)"]],
	},
	exclamation: {
		wrong: [
			["en", "Copied!"],
			["zh", "已复制！"],
		],
		right: [["en", "Copied"]],
	},
	ampersand: { wrong: [["en", "Models & providers"]], right: [["en", "Models and providers"]] },
	"error-start": {
		wrong: [
			["en", "Failed to save the agent"],
			["fr", "Échec du chargement"],
			["fr", "Échec de l’enregistrement"],
		],
		right: [
			["en", "Failed"],
			["fr", "Échec"],
			["en", "Could not save the agent"],
		],
	},
	waiting: {
		wrong: [["zh", "加载中…"]],
		right: [
			["zh", "正在加载…"],
			["zh", "正在转录到消息中…"],
			["zh", "运行中"],
		],
	},
	brand: {
		wrong: [["en", "Restart antre to apply it."]],
		right: [
			["en", "Run <code>antre doctor</code>, or edit antre.toml in ~/.antre/"],
			["en", "Restart Antre to apply it."],
		],
	},
	glossary: {
		wrong: [
			["en", "Please try again."],
			["en", "Sign in with a passkey"],
			["en", "Add an LLM"],
			["fr", "Sandboxes"],
			["fr", "Clé d’API"],
			["fr", "Le coffre-fort est verrouillé"],
			["zh", "供应商"],
			["zh", "创建代理"],
			["zh-TW", "帳戶"],
		],
		right: [
			["en", "Work in /home/sandbox, with tools.exec.payload"],
			["fr", "Monté dans /home/sandbox"],
			["fr", "Vos identifiants"],
			["zh", "vLLM"],
			["zh-TW", "代理"],
			["zh-TW", "命令列工具"],
			["en", "Pleased to meet you"],
		],
	},
};

describe("the wording rules of the locales", () => {
	for (const id of new Set<string>(RULES.map((rule: { id: string }) => rule.id))) {
		test(id, () => {
			assert.ok(CASES[id], "this rule has no example");
			for (const [locale, text] of CASES[id].wrong) assert.ok(broken(locale, text).includes(id), text);
			for (const [locale, text] of CASES[id].right) assert.ok(!broken(locale, text).includes(id), text);
		});
	}

	test("an exception is for its keys only", () => {
		assert.deepEqual(broken("en", "Please go on.", "chat:msgActions.continuePrompt"), []);
		assert.deepEqual(broken("en", "Please go on.", "chat:msgActions"), ["glossary"]);
		assert.deepEqual(broken("zh-TW", "頻道", "channels:slack.channel"), []);
		assert.deepEqual(broken("zh-TW", "頻道", "channels:title"), ["glossary"]);
	});
	test("« jeton » is refused only where it counts the use of a model", () => {
		assert.deepEqual(broken("fr", "Jetons en entrée", "metrics:cards.inputTokens"), ["glossary"]);
		assert.deepEqual(broken("fr", "Jeton d’accès", "channels:matrix.authAccessToken"), []);
	});
	test("people search with any word", () => {
		assert.deepEqual(broken("en", "LLMs, sign in", "settings:nav.keywords.providers"), []);
	});
	test("each exception has a reason, and its key exists", () => {
		for (const { id, except } of RULES) {
			for (const [key, reason] of Object.entries(except ?? {})) assert.ok(reason, `${id} ${key}`);
		}
		assert.ok(staleExceptions(["chat:msgActions.concisePrompt"]).includes("errors:chat.continueMessage"));
		assert.ok(!staleExceptions(["chat:msgActions.concisePrompt"]).includes("chat:msgActions.*"));
	});
	test("a problem shows the words around it", () => {
		const [{ found }] = wordingProblems("en", "chat:x", "{{name}} could not be read. Please check the file");
		assert.equal(found, "{…} could not be read. Please check the file");
	});
});

describe("a translation beside its English text", () => {
	const problems = (key: string, english: string, translated: string): string[] =>
		translationProblems(key, english, translated).map(({ found }: { found: string }) => found);

	test("has the same values", () => {
		assert.deepEqual(problems("a", "{{name}} of {{ total }}", "{{total}} / {{name}}"), []);
		assert.deepEqual(problems("a", "{{name}} failed", "{{nom}} a échoué"), ["missing {{name}}", "unknown {{nom}}"]);
	});
	test("may leave the count out of the form for one", () => {
		assert.deepEqual(problems("a_one", "{{count}} message", "Un message"), []);
		assert.deepEqual(problems("a_one", "The only message", "{{total}} 条消息"), []);
		assert.deepEqual(problems("a_one", "The message of {{name}}", "Un message"), ["missing {{name}}"]);
		assert.deepEqual(problems("a_other", "{{count}} messages", "Des messages"), ["missing {{count}}"]);
	});
	test("has the same code and the same tags", () => {
		assert.deepEqual(problems("a", "Run <code>antre doctor</code>", "Lancez <code>antre docteur</code>"), [
			"another <code>",
		]);
		assert.deepEqual(problems("a", "Send <code>/compact [model]</code>", "Envoyez <code>/compact [modèle]</code>"), []);
		assert.deepEqual(problems("a", "<link>Open</link> it", "Ouvrez-le"), ["other tags"]);
		assert.deepEqual(problems("a", "Usage: /btw <question>", "用法：/btw <问题>"), []);
	});
});
