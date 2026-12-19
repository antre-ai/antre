import { localizedApiErrorMessage } from "../../helpers";

/** Why a request was refused: a plain sentence on most routes, JSON with a code from the checks in front of them. */
export async function refusalText(response: Response): Promise<string> {
	const text = await response.text();
	try {
		return localizedApiErrorMessage(JSON.parse(text));
	} catch {
		return text;
	}
}

/** Answers like `fetch`, but throws the reason of a refusal. */
export async function fetchOrThrow(url: string, init?: RequestInit): Promise<Response> {
	const response = await fetch(url, init);
	if (!response.ok) throw new Error((await refusalText(response)) || `HTTP ${response.status}`);
	return response;
}
