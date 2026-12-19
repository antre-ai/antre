import { sendRpc } from "../../helpers";
import type { RpcResponse } from "../../types";
import type { ModePreset } from "./agent-types";

const MAX_ATTEMPTS = 3;

interface UnknownRecord {
	[key: string]: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
	return typeof value === "object" && value !== null;
}

function parseModePayload(value: unknown): ModePreset | null {
	if (!isRecord(value)) return null;
	const id = typeof value.id === "string" ? value.id : "";
	if (!id) return null;
	return {
		id,
		name: typeof value.name === "string" && value.name.trim() ? value.name : id,
		description: typeof value.description === "string" ? value.description : "",
		prompt: typeof value.prompt === "string" ? value.prompt : "",
		builtIn: value.builtIn === true,
	};
}

export function parseModesPayload(value: unknown): ModePreset[] {
	if (!(isRecord(value) && Array.isArray(value.modes))) return [];
	return value.modes.map(parseModePayload).filter((mode): mode is ModePreset => mode !== null);
}

/** A busy server can miss the deadline: asks again before the page shows nothing. */
export async function askAgain<T>(method: string, params: unknown): Promise<RpcResponse<T>> {
	let response = await sendRpc<T>(method, params, { waitForConnection: true });
	for (let attempt = 1; attempt < MAX_ATTEMPTS && response.error?.code === "TIMEOUT"; attempt++) {
		response = await sendRpc<T>(method, params, { waitForConnection: true });
	}
	return response;
}
