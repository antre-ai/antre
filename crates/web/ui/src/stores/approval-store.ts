// ── Exec approval store (signal-based) ──────────────────────
//
// Pending approval requests across every session. The server announces a
// request with `exec.approval.requested` and its end, whatever caused it
// (a client, a channel /approve, the timeout), with `exec.approval.resolved`.

import { signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { withReason } from "../refusal";

export type ApprovalDecision = "approved" | "denied" | "timeout";

export interface PendingApproval {
	requestId: string;
	command: string;
	/** Why the auto permission mode asked instead of deciding. */
	reason: string | null;
	sessionKey: string | null;
	/** Unix epoch ms when the server times the request out; 0 when unknown. */
	expiresAtMs: number;
	/** Allowlist entries "always allow" may store, exact command first; empty when it can only be allowed once. */
	alwaysOptions: string[];
	/** The entry "always allow" stores; one of `alwaysOptions`. */
	alwaysEntry: string | null;
	/** `host:port` when the sandbox asks to reach a site outside the list. */
	site: string | null;
	/** Set while a resolve RPC is in flight. */
	resolving: boolean;
	error: string | null;
}

export interface ApprovalRequestedPayload {
	requestId: string;
	command: string;
	reason?: string | null;
	sessionKey?: string | null;
	expiresAtMs?: number | null;
	alwaysOptions?: string[] | null;
	site?: string | null;
}

export interface ApprovalResolvedPayload {
	requestId: string;
	decision?: ApprovalDecision;
	sessionKey?: string | null;
}

interface PendingRequestView {
	id: string;
	command: string;
	reason?: string | null;
	session_key?: string | null;
	expires_at_ms?: number;
	always_options?: string[];
	site?: string | null;
}

export const pendingApprovals = signal<PendingApproval[]>([]);

export function approvalsForSession(sessionKey: string): PendingApproval[] {
	return pendingApprovals.value.filter((a) => a.sessionKey === sessionKey || a.sessionKey === null);
}

export function sessionHasPendingApproval(sessionKey: string): boolean {
	return pendingApprovals.value.some((a) => a.sessionKey === sessionKey);
}

function upsert(approval: PendingApproval): void {
	const rest = pendingApprovals.value.filter((a) => a.requestId !== approval.requestId);
	pendingApprovals.value = [...rest, approval];
}

function patch(requestId: string, fields: Partial<PendingApproval>): void {
	pendingApprovals.value = pendingApprovals.value.map((a) => (a.requestId === requestId ? { ...a, ...fields } : a));
}

function removeApproval(requestId: string): void {
	pendingApprovals.value = pendingApprovals.value.filter((a) => a.requestId !== requestId);
}

function alwaysFields(options: string[] | null | undefined): Pick<PendingApproval, "alwaysOptions" | "alwaysEntry"> {
	const alwaysOptions = Array.isArray(options) ? options.filter((o) => typeof o === "string" && o.length > 0) : [];
	return { alwaysOptions, alwaysEntry: alwaysOptions[0] ?? null };
}

/** Pick which offered entry "always allow" stores for a request. */
export function chooseAlwaysEntry(requestId: string, entry: string): void {
	const approval = pendingApprovals.value.find((a) => a.requestId === requestId);
	if (!approval?.alwaysOptions.includes(entry)) return;
	patch(requestId, { alwaysEntry: entry });
}

export function handleApprovalRequested(payload: ApprovalRequestedPayload): void {
	if (!payload?.requestId) return;
	upsert({
		requestId: payload.requestId,
		command: payload.command || "",
		reason: payload.reason || null,
		sessionKey: payload.sessionKey ?? null,
		expiresAtMs: Number(payload.expiresAtMs) || 0,
		...alwaysFields(payload.alwaysOptions),
		site: payload.site || null,
		resolving: false,
		error: null,
	});
}

export function handleApprovalResolved(payload: ApprovalResolvedPayload): void {
	if (!payload?.requestId) return;
	removeApproval(payload.requestId);
}

/** Replace the store with the server's pending list (after connect). */
export async function refreshPendingApprovals(): Promise<void> {
	const res = await sendRpc<{ requests?: PendingRequestView[] }>("exec.approval.request", {});
	if (!res?.ok) return;
	const requests = res.payload?.requests || [];
	pendingApprovals.value = requests.map((r) => ({
		requestId: r.id,
		command: r.command,
		reason: r.reason || null,
		sessionKey: r.session_key ?? null,
		expiresAtMs: Number(r.expires_at_ms) || 0,
		...alwaysFields(r.always_options),
		site: r.site || null,
		resolving: false,
		error: null,
	}));
}

export type ApprovalChoice = "once" | "always" | "deny";

/**
 * "always" sends the chosen entry, which the server adds to
 * `tools.exec.allowlist` in antre.toml; "once" approves this request only.
 */
export async function resolvePendingApproval(requestId: string, choice: ApprovalChoice): Promise<boolean> {
	const approval = pendingApprovals.value.find((a) => a.requestId === requestId);
	if (!approval || approval.resolving) return false;
	if (choice === "always" && !approval.alwaysEntry) return false;
	patch(requestId, { resolving: true, error: null });
	const params: Record<string, string> = {
		requestId,
		decision: choice === "deny" ? "denied" : "approved",
	};
	if (choice === "always" && approval.alwaysEntry) params.command = approval.alwaysEntry;
	const res = await sendRpc("exec.approval.resolve", params);
	if (!res?.ok) {
		patch(requestId, { resolving: false, error: withReason(t("common:errors.approvalResolveFailed"), res?.error) });
		return false;
	}
	removeApproval(requestId);
	return true;
}
