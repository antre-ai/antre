// ── /autocompact ─────────────────────────────────────────────

import { formatCompact, formatNumber } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { withReason } from "../../refusal";
import { idKey, serverText } from "../../server-text";
import type { RpcError } from "../../types";
import { compactWindowLabel } from "./ContextCard";

/** Answer of `chat.auto_compact`. */
interface AutocompactAnswer {
	outcome: string;
	model: string;
	/** The size asked for, which may be more than the model can read. */
	requested: number | null;
	window: number;
	source: string;
	contextWindow: number;
	contextWindowKnown: boolean;
	threshold: number;
	/** The sentence of the server, in English. */
	message: string;
}

/** Why the command was refused. */
interface AutocompactRefusal {
	reason?: string;
	min?: number;
	max?: number;
}

function answerText(answer: AutocompactAnswer): string {
	const { model, requested, window, source, contextWindow, contextWindowKnown, threshold, message } = answer;
	const lines = [
		serverText(`chat:autocompact.result.${idKey(answer.outcome)}`, message, { model }),
		t("chat:autocompact.details", {
			window: compactWindowLabel(source, window),
			contextWindow: contextWindowKnown ? formatCompact(contextWindow) : t("common:labels.contextUnknown"),
			threshold: formatCompact(threshold),
		}),
	];
	if (requested !== null && requested > window) {
		lines.push(t("chat:autocompact.beyond", { requested: formatCompact(requested) }));
	}
	return lines.join("\n");
}

function refusalText(error: RpcError | undefined): string {
	const sentence = withReason(t("chat:slash.autocompactFailed"), error);
	const refusal = error?.details as AutocompactRefusal | undefined;
	if (!refusal?.reason) return sentence;
	return serverText(`chat:autocompact.refused.${idKey(refusal.reason)}`, sentence, {
		min: formatNumber(refusal.min ?? 0),
		max: formatNumber(refusal.max ?? 0),
	});
}

/** Run `/autocompact <args>` and say what happened. */
export async function runAutocompactCommand(
	sessionKey: string,
	command: string,
): Promise<{ ok: boolean; text: string }> {
	const res = await sendRpc<AutocompactAnswer>("chat.auto_compact", { sessionKey, command });
	if (res.ok && res.payload) return { ok: true, text: answerText(res.payload) };
	return { ok: false, text: refusalText(res.error) };
}
