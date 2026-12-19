/**
 * Answers some RPC methods in place of the server, from the first connection on, and lets the others
 * reach it. Call it before the page opens. `answers` maps a method to a function of its params that
 * gives `{ ok, payload }` or `{ ok, error }`. Returns the calls it answered.
 */
async function mockRpc(page, answers) {
	const calls = [];
	await page.routeWebSocket("**/ws/chat", (ws) => {
		const server = ws.connectToServer();
		ws.onMessage((message) => {
			const request = typeof message === "string" ? JSON.parse(message) : {};
			const answer = answers[request.method];
			if (!answer) {
				server.send(message);
				return;
			}
			calls.push({ method: request.method, params: request.params });
			ws.send(JSON.stringify({ type: "res", id: request.id, ...answer(request.params) }));
		});
	});
	return calls;
}

/** The params of the calls made to one method. */
function paramsOf(calls, method) {
	return calls.filter((call) => call.method === method).map(({ params }) => params);
}

module.exports = { mockRpc, paramsOf };
