// Provider accounts answered in front of the gateway: chosen RPCs get a mock
// answer, everything else still reaches the real server.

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

/**
 * Answer the RPCs named in `handlers` (a payload, or a function of the params;
 * `{ __error }` refuses, a promise answers late). `connectAfterMs` opens the socket
 * that late. Returns the calls made to them, in order.
 */
async function mockRpcs(page, handlers, { connectAfterMs = 0 } = {}) {
	const calls = [];
	let socket = null;
	const answers = { "models.list": MODELS, "providers.accounts.choices": CHOICES, ...handlers };
	await page.routeWebSocket("**/ws/chat", async (ws) => {
		if (connectAfterMs) await new Promise((resolve) => setTimeout(resolve, connectAfterMs));
		socket = ws;
		const server = ws.connectToServer();
		ws.onMessage((message) => {
			const frame = typeof message === "string" ? JSON.parse(message) : null;
			if (!(frame?.method && Object.hasOwn(answers, frame.method))) {
				server.send(message);
				return;
			}
			calls.push({ method: frame.method, params: frame.params || {} });
			const answer = answers[frame.method];
			const given = typeof answer === "function" ? answer(frame.params || {}) : answer;
			const reply = (payload) =>
				ws.send(
					JSON.stringify(
						payload?.__error
							? { type: "res", id: frame.id, ok: false, error: { code: "INVALID_REQUEST", message: payload.__error } }
							: { type: "res", id: frame.id, ok: true, payload },
					),
				);
			// Only a promise waits: the other answers keep the order of the calls.
			if (given instanceof Promise) given.then(reply);
			else reply(given);
		});
		server.onMessage((message) => ws.send(message));
	});
	return {
		calls,
		params: (method) => calls.filter((call) => call.method === method).map((call) => call.params),
		emit: (event, payload = {}) => socket.send(JSON.stringify({ type: "event", event, payload })),
	};
}

/** An answer for `mockRpcs` that is given when the test calls `give`. */
function lateAnswer() {
	let give;
	const answer = new Promise((resolve) => {
		give = resolve;
	});
	return { answer, give };
}

module.exports = { account, choice, CHOICES, HOME, lateAnswer, limit, mockRpcs, MODELS, WORK };
