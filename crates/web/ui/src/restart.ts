// ── Restart of the server from a page ────────────────────────

import { t } from "./i18n";
import { type ApiRefusal, answerReason } from "./refusal";

const POLL_MS = 1000;
const MAX_POLLS = 30;

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, POLL_MS));

/**
 * Restart Antre and reload the page once it answers again. Resolves only when
 * that did not work, with the reason.
 */
export async function restartAndReload(): Promise<string> {
	// The connection may drop before the answer: only a refusal stops here.
	const response = await fetch("/api/restart", { method: "POST" }).catch(() => null);
	if (response && response.status >= 400) {
		const body = (await response.json().catch(() => ({}))) as ApiRefusal;
		if (body.error) return answerReason(body);
	}
	for (let poll = 0; poll < MAX_POLLS; poll++) {
		await pause();
		const alive = await fetch("/api/gon").catch(() => null);
		if (alive?.ok) {
			window.location.reload();
			return "";
		}
	}
	return t("settings:config.serverNotBack");
}
