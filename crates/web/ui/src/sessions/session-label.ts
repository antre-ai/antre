// ── Session display name ────────────────────────────────────

import { t } from "../i18n";

const GENERATED_KEY = /^session:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The session's title; a generated key reads as "New session" until it gets one. */
export function sessionDisplayName(session: { key: string; label?: string | null }): string {
	const label = session.label?.trim();
	if (label) return label;
	return GENERATED_KEY.test(session.key) ? t("sessions:list.newSession") : session.key;
}
