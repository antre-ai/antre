// ── Shared identity RPC wrappers and validation ───────────────
//
// Used by page-settings.js and onboarding-view.js.

import { APP_NAME } from "./branding";
import { sendRpc } from "./helpers";

/** What is wrong with each field; empty when both are there. */
export interface IdentityErrors {
	name?: string;
	userName?: string;
}

export interface IdentityFields {
	name?: string;
	emoji?: string;
	theme?: string;
	soul?: string;
	user_name?: string;
	user_timezone?: string;
}

import { t } from "./i18n";
import type { RpcResponse } from "./types/rpc";

interface UpdateIdentityOptions {
	agentId?: string;
}

/**
 * Validate identity fields before submission.
 */
export function validateIdentityFields(name: string, userName: string): IdentityErrors {
	const errors: IdentityErrors = {};
	if (!name.trim()) errors.name = t("onboarding:identityErrors.agent");
	if (!userName.trim()) errors.userName = t("onboarding:identityErrors.user");
	return errors;
}

/** The server calls an agent nobody named "antre", in lower case. */
export function agentDisplayName(name: string | undefined): string {
	return !name || name === APP_NAME.toLowerCase() ? APP_NAME : name;
}

function isMissingMethodError(res: RpcResponse | null | undefined): boolean {
	const message = res?.error?.message;
	if (typeof message !== "string") return false;
	const lower = message.toLowerCase();
	return lower.includes("method") && (lower.includes("not found") || lower.includes("unknown"));
}

/**
 * Update agent identity fields.
 */
export function updateIdentity(fields: IdentityFields, options: UpdateIdentityOptions = {}): Promise<RpcResponse> {
	const agentId = options.agentId;
	if (!agentId) {
		return sendRpc("agent.identity.update", fields);
	}
	const params = { ...fields, agent_id: agentId };
	return sendRpc("agents.identity.update", params).then((res) => {
		if (res?.ok || !isMissingMethodError(res as RpcResponse)) return res as RpcResponse;
		return sendRpc("agent.identity.update", fields) as unknown as Promise<RpcResponse>;
	}) as unknown as Promise<RpcResponse>;
}
