// Provider accounts answered in front of the gateway.

const { lateAnswer, mockRpcs: mockSomeRpcs } = require("./mock-rpc");

const HOUR = 3_600_000;

function account(id, label, extra = {}) {
	return {
		id: `acc_${id}`,
		slug: id,
		label,
		credential: "api_key",
		origin: "ui",
		reference: null,
		keyHint: "1111",
		login: null,
		endpoint: null,
		standby: false,
		enabled: true,
		readOnly: false,
		protection: "vault",
		status: "ready",
		limits: [],
		...extra,
	};
}

function limit(kind, hours, extra = {}) {
	return { kind, until: Date.now() + hours * HOUR, resetKnown: true, message: kind, ...extra };
}

const WORK = account("work", "Work");
const HOME = account("home", "Home", {
	keyHint: "2222",
	status: "limited",
	limits: [limit("quota_weekly", 30)],
});

const MODELS = [
	{ id: "kimi-code::kimi-k3", provider: "kimi-code", displayName: "Kimi K3", supportsTools: true },
	{ id: "zai-code::glm-5.3", provider: "zai-code", displayName: "GLM 5.3", supportsTools: true },
];

function choice({ id, slug, label, status, limits }) {
	return { id, slug, label, status, limits };
}

/** `providers.accounts.choices` for kimi-code with two accounts; zai-code has one. */
const CHOICES = { providers: { "kimi-code": { automatic: "rotate", accounts: [choice(WORK), choice(HOME)] } } };

/** `mockRpcs`, with two models and the accounts of one of their providers. */
function mockRpcs(page, handlers, options) {
	return mockSomeRpcs(page, { "models.list": MODELS, "providers.accounts.choices": CHOICES, ...handlers }, options);
}

module.exports = { account, choice, CHOICES, HOME, lateAnswer, limit, mockRpcs, MODELS, WORK };
