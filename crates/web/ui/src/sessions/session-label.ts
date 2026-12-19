// ── Session display name ────────────────────────────────────

import { t } from "../i18n";

const GENERATED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether only the server's list can tell its name. */
export function hasGeneratedKey(key: string): boolean {
	return GENERATED_ID.test(key.slice(key.indexOf(":") + 1));
}

/** A run is named after its job, when the job keeps one session for all its runs. */
function cronRunName(key: string): string {
	const job = key.slice("cron:".length);
	if (job === "heartbeat") return t("settings:nav.items.heartbeat");
	return hasGeneratedKey(key) ? t("sessions:row.cronRun") : job;
}

/** The session's title; a generated key reads as "New session" until it gets one. */
export function sessionDisplayName(session: { key: string; label?: string | null }): string {
	const label = session.label?.trim();
	if (label) return label;
	if (session.key.startsWith("cron:")) return cronRunName(session.key);
	return session.key.startsWith("session:") && hasGeneratedKey(session.key)
		? t("sessions:list.newSession")
		: session.key;
}
