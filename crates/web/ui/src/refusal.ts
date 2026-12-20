// Why a call failed, in the words that say the most: the translation of its code, or the sentence of the server for the
// codes whose translation only says that it failed. That sentence is in English.

import { hasTranslation, t } from "./i18n";
import type { RpcError } from "./types";

/** Among the `_FAILED` ones, the text of `FILES_STORAGE_FAILED` alone says more than the server: where to look. */
const VAGUE_CODE =
	/^(INTERNAL|INVALID_REQUEST|UNAVAILABLE|NOT_FOUND|CONFLICT|FORBIDDEN|CONFIG_INVALID_TOML|TAILSCALE_CONFIG_INVALID|CONFIG_RESTART_INVALID|(?!FILES_STORAGE)\w+_FAILED)$/;

/** What every route that needs the vault answers while it is locked: the one refusal without a code. */
const VAULT_SEALED = "vault is sealed";

/** The text of an error code, or "" when no locale has it. */
export function codeText(code: string | undefined): string {
	const key = `errors:codes.${code}`;
	return code && hasTranslation(key) ? t(key) : "";
}

/** The lines where the parsers of TOML and of cron point at a mistake, between what names it and what explains it. */
const DRAWING =
	/(TOML parse error at line \d+, column \d+)(?:\n[^\n]*){3}\n|(invalid cron expression [^\n]*)\n *\^ *\n/g;

/** A line written several times in a row, as `ssh-keyscan` does: once for each kind of key. */
const REPEATED = /^(.+)(?:\n\1)+$/gm;

/** Any other answer of several lines keeps them all: the output of git or of a tool has its reason anywhere. */
function plain(text: string): string {
	return text.trim().replace(DRAWING, "$1$2: ").replace(REPEATED, "$1");
}

/** From the `error` of an RPC answer, or from what a `catch` got. `fallback` is for a call that failed without a word. */
export function reasonOf(cause: unknown, fallback = t("common:errors.unknown")): string {
	if (typeof cause === "string") return plain(cause) || fallback;
	const { code, message, serverMessage } = (cause ?? {}) as Partial<RpcError>;
	return plain((VAGUE_CODE.test(code ?? "") && serverMessage) || message || fallback);
}

/** "Could not save: the disk is full", from what `reasonOf` takes. */
export function withReason(failed: string, cause: unknown): string {
	if (!cause) return failed;
	return t("common:errors.withReason", { failed: failed.replace(/[.。]$/, ""), reason: reasonOf(cause) });
}

// ── Answers over HTTP ────────────────────────────────────────

/** What a route answers when it refuses. */
export interface ApiRefusal {
	code?: string;
	error?: string;
}

export function answerReason(answer: ApiRefusal | null | undefined, fallback = t("common:errors.unknown")): string {
	const said = answer?.error ?? "";
	const code = said === VAULT_SEALED ? "VAULT_SEALED" : answer?.code;
	return plain((VAGUE_CODE.test(code ?? "") && said) || codeText(code) || said || fallback);
}

/** What a status says by itself: a proxy in front of Antre refuses what is too large, and answers for it when it is down. */
function statusReason(status: number): string {
	if (status === 413) return codeText("PAYLOAD_TOO_LARGE");
	return status >= 502 && status <= 504 ? t("common:errors.serverUnreachableHint") : `HTTP ${status}`;
}

/** Most routes answer with a sentence, others with JSON. A page comes from a proxy and gives no reason. */
export async function responseReason(response: Response, fallback = statusReason(response.status)): Promise<string> {
	if (response.headers.get("content-type")?.includes("html")) return fallback;
	const text = await response.text().catch(() => "");
	try {
		return answerReason(JSON.parse(text), fallback);
	} catch {
		return plain(text) || fallback;
	}
}

/** Answers like `fetch`, but when nothing answers it says so in words, not in those of the browser. */
export async function fetchAnswer(url: string, init?: RequestInit): Promise<Response> {
	try {
		return await fetch(url, init);
	} catch (cause) {
		// Only here: elsewhere a `TypeError` is a fault of the page. An aborted request throws something else.
		throw cause instanceof TypeError ? new Error(t("common:errors.serverUnreachableHint")) : cause;
	}
}

/** As `fetchAnswer`, and throws the reason of a refusal. `fallback` is for one without a word. */
export async function fetchOrThrow(url: string, init?: RequestInit, fallback?: string): Promise<Response> {
	const response = await fetchAnswer(url, init);
	if (!response.ok) throw new Error(await responseReason(response, fallback));
	return response;
}

/**
 * As `fetchOrThrow`, for a feature that this version may come without: its route then answers 404, or with the page of
 * the app.
 */
export async function fetchOptional<Body>(url: string): Promise<Body | "notBuilt"> {
	const response = await fetchAnswer(url);
	const isJson = response.headers.get("content-type")?.includes("application/json");
	if (response.status === 404 || (response.ok && !isJson)) return "notBuilt";
	if (!response.ok) throw new Error(await responseReason(response));
	return response.json();
}
