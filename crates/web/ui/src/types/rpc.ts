// ── RPC helper types ────────────────────────────────────────────
//
// Mirrors the WebSocket RPC frame shape used by `ws-connect.js` and
// `helpers.js`. The server sends `{ type: "res", id, ok, payload?, error? }`.

/** Error detail inside an RPC response. */
export interface RpcError {
	code: string;
	message: string;
	serverMessage?: string;
	/** What the error is about, when the method documents it. */
	details?: unknown;
}

/**
 * Generic RPC response envelope.
 *
 * Successful responses have `ok: true` and `payload` with the result.
 * Failed responses have `ok: false` and `error` with a code + message.
 */
export interface RpcResponse<T = unknown> {
	ok: boolean;
	payload?: T;
	error?: RpcError;
}
