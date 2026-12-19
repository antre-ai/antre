// The rules of "Words" in docs/src/design-system.md that a program can check.
// Each one looks at one text of one language, and names the key that breaks it.

const ENGLISH = ["en"];
const FRENCH = ["fr"];
const SIMPLIFIED = ["zh"];
const TRADITIONAL = ["zh-TW"];
const CHINESE = [...SIMPLIFIED, ...TRADITIONAL];

/** Stands for what is not a sentence: code, an address, a value. */
const HOLE = "\ufffc";
const NOT_PROSE = /<code>[\s\S]*?<\/code>|`[^`]*`|https?:\/\/\S+|agent:<id>|\{\{[^}]*\}\}|\$t\([^)]*\)/g;

/** People search the settings with any name, the old ones too. */
const SEARCH_WORDS = /^settings:nav\.keywords\./;

/** Whole words only, never a piece of a path, a file, an option or a setting: `/home/sandbox`, `antre.toml`. */
function words(pattern, flags = "iu") {
	return new RegExp(`(?<![\\p{L}\\p{N}_./-])(?:${pattern})(?![\\p{L}\\p{N}_/=-]|\\.\\p{L})`, flags);
}

/** A word that the glossary replaces. `say` is the word to use. */
function forbid(locales, find, say, except) {
	return { id: "glossary", locales, find, say: `say ${say}`, except };
}

const COMMAND_SYNTAX = {
	"chat:goal.refused.usage": "the syntax of a command",
	"chat:goal.result.none": "the syntax of a command",
	"chat:questions.jsonInvalid": "an example of JSON",
	"connectors:datasets.overridesPlaceholder": "an example of JSON",
};

/**
 * `find` is what is wrong, in a text whose code, addresses and values are holes.
 * `except` gives the keys that may have it, and why; `*` stands for any end of a key.
 */
export const RULES = [
	// Signs
	{
		id: "french-space",
		locales: FRENCH,
		find: /[^\u00a0\s][:;?!»](?=[\s)<]|$)| [:;?!»](?=[\s)<»]|$)|«[^\u00a0]/u,
		say: "a no-break space (U+00A0) goes before : ; ? ! » and after «",
		except: COMMAND_SYNTAX,
	},
	{ id: "apostrophe", locales: FRENCH, find: /\p{L}'[\p{L}<\ufffc]/u, say: "the apostrophe is ’" },
	{ id: "ellipsis", find: /\.{3}|……/, say: "the ellipsis is one character: …" },
	{
		id: "quotes",
		find: { en: /"|[«»「」]/, fr: /"|[“”「」]/, zh: /"|[«»「」]/, "zh-TW": /"|[“”«»]/ },
		say: "quotes are “ ” in English and Simplified Chinese, « » in French, 「 」 in Traditional Chinese",
		except: COMMAND_SYNTAX,
	},
	{
		id: "chinese-signs",
		locales: CHINESE,
		find: /[\u3400-\u9fff][,;:?!()]|[,;:?!()][\u3400-\u9fff]/,
		say: "between Chinese characters the signs are full-width: ，；：？！（）",
	},
	{
		id: "chinese-space",
		locales: CHINESE,
		find: /[\u3400-\u9fff][A-Za-z0-9]|[A-Za-z0-9%][\u3400-\u9fff]/,
		say: "a space goes between Chinese and Latin words or numbers",
	},

	// What the library draws
	{
		id: "arrow",
		find: /→|⇒|->|=>|\p{L} > /u,
		say: "a path is written with “ › ”, and the library draws the other arrows",
	},
	{
		id: "symbol",
		find: /^\s*\+\s|[←↑↓↗↘×✓✔✕✖✗✘▸▾▶◀►•●○★☆]|(?![©®™])\p{Extended_Pictographic}/u,
		say: "the library draws the symbols: use an icon",
		except: {
			"channels:edit.ackReactionsHint": "names the reactions that the bot sends",
			"channels:edit.reactionTriggersHint": "names the reaction that approves",
			"images:daytonaFromEnv": "stands for a secret that is not shown",
			"images:setInConfig": "stands for a secret that is not shown",
			"images:vercelFromEnv": "stands for a secret that is not shown",
			"settings:terminal.sizeTitle": "the sign of a size, columns × rows",
		},
	},
	{ id: "step-number", find: /^\d+\. /, say: "`Steps` draws the numbers" },

	// Sentences
	{ id: "count", find: /\p{L}\((?:s|es|x|e|ne|nes|aux)\)/u, say: "a count has a _one key and an _other key" },
	{
		id: "exclamation",
		find: /[!！]/,
		say: "no exclamation mark",
		except: {
			"chat:welcome.greeting*": "a greeting",
			"onboarding:summary.reportingForDuty": "a greeting",
		},
	},
	{
		id: "ampersand",
		find: / & /,
		say: "write “and”, « et », 和 or 與",
		except: {
			"channels:matrix.tokenWhere": "“Help & About” is a page of Element",
			"channels:slack.*": "“OAuth & Permissions” is a page of Slack",
		},
	},
	{
		id: "error-start",
		find: { en: /^(?:Failed to|Unable to)\b/, fr: /^(?:Échec (?:de|du|des)\b|Échec de l’)/u },
		say: "an error starts with “Could not…”, « Impossible de… »",
	},
	{ id: "waiting", locales: CHINESE, find: /^(?!.*正在).*(?<!运行|執行)中…/u, say: "what is being done is 正在…, not …中…" },
	{
		id: "brand",
		find: words("antre", "u"),
		say: "Antre has a capital letter, except in a command or a file name, which is code",
		except: { "projects:editForm.branchPrefixPlaceholder": "the prefix of the branches, as git writes it" },
	},

	// Words of the glossary
	forbid(ENGLISH, words("please"), "what to do, without “please”", {
		"chat:msgActions.*": "sent to the agent",
		"errors:chat.continueMessage": "sent to the agent",
	}),
	forbid(ENGLISH, words("successfully"), "what is done, without “successfully”"),
	forbid(ENGLISH, words("sign(?:ed|ing)?[ -](?:in|out)|sign-?ins?"), "log in, log out, login"),
	forbid(
		ENGLISH,
		words("cancell(?:ed|ing)|(?:summar|organ|recogn|author|custom|optim|synchron|initial)is(?:e|ed|es|ing|ation)"),
		"it with the American spelling: canceled, summarized",
	),
	forbid(ENGLISH, words("(?:col|behavi|fav)our\\w*|centre|grey|licence|catalogue"), "it with the American spelling"),
	forbid(ENGLISH, words("llms?"), "model or provider", { "settings:memory.qmdSearchType": "a value of the engine" }),
	forbid(ENGLISH, words("authtokens?"), "authentication token"),
	forbid(ENGLISH, words("dms?"), "direct message"),
	forbid(ENGLISH, words("guilds?"), "server"),
	forbid(ENGLISH, words("upstream"), "provider"),
	forbid(ENGLISH, words("payload"), "what was sent"),
	forbid(ENGLISH, words("rate limit(?:ed|s)?|out of quota"), "too many requests, request limit, quota used up"),
	forbid(ENGLISH, words("scheduled (?:job|task)s?|crons"), "cron job"),
	forbid(ENGLISH, words("leave(?: \\p{L}+){0,4} blank|if blank"), "empty"),

	forbid(FRENCH, words("sandbox(?:es)?"), "bac à sable", { "images:vercelTitle": "the name of a product" }),
	forbid(FRENCH, words("llms?"), "modèle ou fournisseur", { "settings:memory.qmdSearchType": "a value of the engine" }),
	forbid(FRENCH, words("backends?"), "moteur, ou service"),
	forbid(FRENCH, words("coffres?[- ]forts?|coffre chiffré"), "coffre"),
	forbid(FRENCH, words("clés? d[’']API"), "clé API"),
	forbid(FRENCH, words("accès distants?"), "accès à distance"),
	forbid(FRENCH, words("tâches? cron"), "tâche planifiée"),
	forbid(FRENCH, words("veuillez"), "ce qu’il faut faire, sans « veuillez »"),
	forbid(FRENCH, words("listes? autorisées?|listes? d[’']autorisation|listes? blanches?"), "personnes autorisées"),
	forbid(FRENCH, words("statuts?"), "état"),
	forbid(FRENCH, words("panneaux?"), "volet"),
	forbid(FRENCH, words("dériver"), "dupliquer"),
	forbid(FRENCH, words("rafraîchir|rafraîchissez"), "actualiser"),
	forbid(FRENCH, words("runs?"), "exécution"),
	forbid(FRENCH, words("identifiant"), "ID"),
	forbid(FRENCH, words("changements"), "modifications"),
	forbid(FRENCH, words("agendas?"), "calendrier"),
	forbid(FRENCH, words("libellés?"), "étiquette"),
	forbid(FRENCH, words("débit limité|limite de débit"), "trop de requêtes, limite de requêtes"),
	forbid(FRENCH, words("points? de contrôle"), "point de restauration"),
	forbid(FRENCH, words("profil source"), "source"),
	{
		id: "glossary",
		locales: FRENCH,
		only: /^(?:metrics:|crons:runs\.|settings:openaiApi\.usage)/,
		find: words("jetons?"),
		say: "say token: what a model counts, « jeton » is what proves who you are",
	},

	forbid(SIMPLIFIED, /供应商|提供方/, "提供商"),
	forbid(SIMPLIFIED, /沙箱/, "沙盒"),
	forbid(SIMPLIFIED, /您/, "你"),
	forbid(SIMPLIFIED, /禁用/, "停用"),
	forbid(SIMPLIFIED, /白名单|允许名单/, "允许列表"),
	forbid(SIMPLIFIED, /大语言模型|(?<![A-Za-z])LLM/, "模型", { "settings:memory.qmdSearchType": "a value of the engine" }),
	forbid(SIMPLIFIED, /代理/, "智能体", {
		"channels:edit.slackEndpointHint": "a proxy",
		"channels:slack.apiBaseUrlHint": "a proxy",
		"settings:networkAudit.about": "a proxy",
		"settings:ssh.failure.authFailed": "the SSH agent",
		"settings:ssh.localConfig": "the SSH agent",
	}),
	forbid(SIMPLIFIED, /注册表/, "模组库"),
	forbid(SIMPLIFIED, /认证/, "身份验证"),
	forbid(SIMPLIFIED, /注销/, "退出登录"),
	forbid(SIMPLIFIED, /计算机/, "电脑"),
	forbid(SIMPLIFIED, /线程/, "话题"),
	forbid(SIMPLIFIED, /评审/, "审查"),
	forbid(SIMPLIFIED, /审阅/, "审核"),
	forbid(SIMPLIFIED, /回合|轮次/, "轮"),
	forbid(SIMPLIFIED, /转写/, "转录"),

	forbid(TRADITIONAL, /沙箱/, "沙盒"),
	forbid(TRADITIONAL, /您/, "你"),
	forbid(TRADITIONAL, /帳戶/, "帳號"),
	forbid(TRADITIONAL, /密鑰/, "金鑰"),
	forbid(TRADITIONAL, /組態/, "設定, 設定檔"),
	forbid(TRADITIONAL, /智慧體|智能體/, "代理"),
	forbid(TRADITIONAL, /登錄檔/, "模組庫"),
	forbid(TRADITIONAL, /對話串/, "討論串"),
	forbid(TRADITIONAL, /(?<![A-Za-z])LLM/, "模型", { "settings:memory.qmdSearchType": "a value of the engine" }),
	forbid(TRADITIONAL, /頻道/, "渠道", {
		"channels:slack.*": "a channel of Slack",
		"channels:discord.*": "a channel of Discord",
		"channels:form.mentionModeNoneChannels": "a channel of the service",
		"connectors:datasets.channel*": "a channel of the service",
	}),
	forbid(TRADITIONAL, /命令(?!列)/, "指令"),
	forbid(TRADITIONAL, /腳本/, "指令碼"),
	forbid(TRADITIONAL, /脈絡/, "上下文"),
	forbid(TRADITIONAL, /本地/, "本機"),
	forbid(TRADITIONAL, /鉤子|掛鉤/, "Hook"),
	forbid(
		TRADITIONAL,
		/默認|服務器|軟件|硬件|網絡|視頻|信息|數據|菜單|屏幕|激活|打印|粘貼|接口|登錄(?!檔)/,
		"the word of Taiwan: 預設, 伺服器, 軟體, 硬體, 網路, 影片, 訊息, 資料, 選單, 螢幕, 啟用, 列印, 貼上, 介面, 登入",
	),
];

function keyMatches(pattern, key) {
	return pattern.endsWith("*") ? key.startsWith(pattern.slice(0, -1)) : key === pattern;
}

function reasonFor(rule, key) {
	const pattern = Object.keys(rule.except ?? {}).find((one) => keyMatches(one, key));
	return pattern && rule.except[pattern];
}

function patternFor(rule, locale) {
	if (!(rule.find instanceof RegExp)) return rule.find[locale];
	return (rule.locales ?? [locale]).includes(locale) ? rule.find : undefined;
}

/** What one text does wrong: `[{ id, say, found }]`. `key` is "settings:nav.items.agents". */
export function wordingProblems(locale, key, text) {
	if (SEARCH_WORDS.test(key)) return [];
	const prose = text.replace(NOT_PROSE, HOLE);
	const problems = [];
	for (const rule of RULES) {
		const found = patternFor(rule, locale)?.exec(prose);
		if (!found || (rule.only && !rule.only.test(key)) || reasonFor(rule, key)) continue;
		const from = Math.max(0, found.index - 30);
		const around = prose.slice(from, found.index + found[0].length + 30);
		problems.push({ id: rule.id, say: rule.say, found: around.replaceAll(HOLE, "{…}").replaceAll("\n", " ").trim() });
	}
	return problems;
}

const valuesOf = (text) => new Set([...text.matchAll(/\{\{\s*([\w.]+)/g)].map(([, name]) => name));
/** The name of an argument may be translated: `/compact [model]`. */
const codeOf = (text) =>
	(text.match(/<code>[\s\S]*?<\/code>/g) ?? []).map((code) => code.replace(/\[[^\]]*\]/g, "[]")).sort().join(" ");
const tagsOf = (text) => (text.match(/<\/\w+>/g) ?? []).sort().join(" ");

/**
 * What a translation lost or added beside the English text. The form for one may leave its count out, and have a
 * value that English leaves out: it gets the same values as the other form.
 */
export function translationProblems(key, english, translated) {
	const problems = [];
	const add = (found) =>
		problems.push({
			id: "same-values",
			say: "the translation has the values and the markup of the English text",
			found,
		});
	const [wanted, given] = [valuesOf(english), valuesOf(translated)];
	for (const name of new Set([...wanted, ...given])) {
		if (wanted.has(name) === given.has(name)) continue;
		if (key.endsWith("_one") && (name === "count" || given.has(name))) continue;
		add(`${wanted.has(name) ? "missing" : "unknown"} {{${name}}}`);
	}
	if (codeOf(english) !== codeOf(translated)) add("another <code>");
	else if (tagsOf(english) !== tagsOf(translated)) add("other tags");
	return problems;
}

/** Exceptions whose key is gone, so that the list does not outlive the texts. */
export function staleExceptions(keys) {
	const patterns = new Set(RULES.flatMap((rule) => Object.keys(rule.except ?? {})));
	return [...patterns].filter((pattern) => !keys.some((key) => keyMatches(pattern, key)));
}
