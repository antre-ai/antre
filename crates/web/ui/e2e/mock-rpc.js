// RPCs answered in front of the gateway: the chosen ones get a mock answer, the others still reach the real server.

const { expect } = require("./base-test");

/** The answer of a handler that leaves this call to the server. */
const FROM_SERVER = Symbol("from server");

/** What stands between a page and its server: Playwright can route a socket only once. */
const mocks = new WeakMap();

function responseTo(id, payload) {
	if (payload?.__error === undefined) return { type: "res", id, ok: true, payload };
	const { __error: refusal } = payload;
	const error = typeof refusal === "string" ? { code: "INVALID_REQUEST", message: refusal } : refusal;
	return { type: "res", id, ok: false, error };
}

async function routeSocket(page, connectAfterMs) {
	const mock = { answers: {}, seen: [], records: [], socket: null };
	mocks.set(page, mock);
	await page.routeWebSocket("**/ws/chat", async (socket) => {
		if (connectAfterMs) await new Promise((resolve) => setTimeout(resolve, connectAfterMs));
		mock.socket = socket;
		const server = socket.connectToServer();
		socket.onMessage((message) => {
			const { id, method, params = {} } = typeof message === "string" ? JSON.parse(message) : {};
			if (method) mock.seen.push(method);
			const answer = Object.hasOwn(mock.answers, method) ? mock.answers[method] : FROM_SERVER;
			const given = typeof answer === "function" ? answer(params) : answer;
			if (given === FROM_SERVER) {
				server.send(message);
				return;
			}
			for (const calls of mock.records) calls.push({ method, params });
			const reply = (payload) => socket.send(JSON.stringify(responseTo(id, payload)));
			// Only a promise waits: the other answers keep the order of the calls.
			if (given instanceof Promise) given.then(reply);
			else reply(given);
		});
		server.onMessage((message) => socket.send(message));
	});
	return mock;
}

/**
 * Answers the RPCs named in `handlers`: with a payload, or with a function of the params. `{ __error }` refuses, with a
 * text or a `{ code, message }`, and a promise answers late. The first call for a page comes before it opens, and
 * `connectAfterMs` opens the socket that late; the next calls add their answers to it. Gives back the calls made from
 * now on, in order.
 */
async function mockRpcs(page, handlers = {}, { connectAfterMs = 0 } = {}) {
	const mock = mocks.get(page) ?? (await routeSocket(page, connectAfterMs));
	Object.assign(mock.answers, handlers);
	const calls = [];
	mock.records.push(calls);
	return {
		calls,
		params: (method) => calls.filter((call) => call.method === method).map((call) => call.params),
		/** How many times the page asked for `method`, whoever answered. */
		count: (method) => mock.seen.filter((seen) => seen === method).length,
		/** From now on the server answers `method`. */
		release: (method) => {
			delete mock.answers[method];
		},
		emit: (event, payload = {}) => mock.socket.send(JSON.stringify({ type: "event", event, payload })),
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

/** Keeps the calls of `method` waiting: `answer(payload)` answers the oldest one, `answer(payload, index)` another. */
async function holdRpc(page, method) {
	const waiting = [];
	const hold = () => {
		const { answer, give } = lateAnswer();
		waiting.push(give);
		return answer;
	};
	await mockRpcs(page, { [method]: hold });
	return {
		count: () => waiting.length,
		async answer(payload, index) {
			const position = () => index ?? waiting.findIndex(Boolean);
			await expect.poll(() => Boolean(waiting[position()])).toBe(true);
			const given = position();
			waiting[given](payload);
			waiting[given] = null;
			// The page has read the answer when this returns.
			await new Promise(setImmediate);
			await page.evaluate(() => null);
		},
	};
}

module.exports = { FROM_SERVER, holdRpc, lateAnswer, mockRpcs };
