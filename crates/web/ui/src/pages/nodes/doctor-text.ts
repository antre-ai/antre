// ── Sentences of the remote execution checks ─────────────────

import { t } from "../../i18n";
import { idKey, serverText } from "../../server-text";

export interface DoctorCheck {
	id: string;
	level: "ok" | "warn" | "error";
	title: string;
	message: string;
	hint?: string | null;
	/** What the check found; the server sentences are the fallback. */
	code?: string;
	params?: Record<string, string | number>;
}

export interface SshFailure {
	failure_code?: string | null;
	failure_hint?: string | null;
}

const COUNTS: Record<string, string> = {
	keys: "keys",
	targets: "targets",
	pinned: "pinnedTargets",
	encrypted: "encryptedKeys",
};

/** The inventory holds four counts, each with its own plural. */
function inventoryParams(params: Record<string, string | number>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(COUNTS).map(([name, param]) => [
			name,
			t(`settings:nodes.checks.count.${name}`, { count: Number(params[param] ?? 0) }),
		]),
	);
}

export function checkLevel(check: DoctorCheck): string {
	return serverText(`settings:nodes.checkLevel.${check.level}`, check.level);
}

export function checkTitle(check: DoctorCheck): string {
	return serverText(`settings:nodes.checks.title.${idKey(check.id)}`, check.title);
}

export function checkMessage(check: DoctorCheck): string {
	const params = check.code === "inventory" ? inventoryParams(check.params ?? {}) : check.params;
	return serverText(`settings:nodes.checks.message.${check.code}`, check.message, params);
}

/** The three ways to run commands share one hint: how to change it. */
export function checkHint(check: DoctorCheck): string {
	if (!check.hint) return "";
	const key = check.id === "exec-host" ? "execHost" : check.code;
	return serverText(`settings:nodes.checks.hint.${key}`, check.hint, check.params);
}

/** What to do after a failed SSH test; empty when the server has no advice. */
export function sshFailureHint(failure: SshFailure): string {
	return serverText(`settings:ssh.failure.${idKey(failure.failure_code ?? "")}`, failure.failure_hint);
}
