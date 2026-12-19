import { t } from "./i18n";
import type { RpcError } from "./types";

/** Their translation says that it failed, not why: the reason is in the words of the server. */
const VAGUE_CODES = new Set(["INTERNAL", "INVALID_REQUEST"]);

/** Parsers draw the place of a mistake between the line that names it and the one that explains it. */
function oneLine(text: string): string {
	const lines = text.trim().split("\n");
	return lines.length > 1 ? `${lines[0].trim()}: ${lines[lines.length - 1].trim()}` : lines[0];
}

/** Why the server refused, to end a sentence such as "Could not save the job: …". */
export function refusalReason(error: RpcError | null | undefined): string {
	const reason = error && VAGUE_CODES.has(error.code) ? error.serverMessage : undefined;
	return oneLine(reason || error?.message || t("common:errors.unknown"));
}
