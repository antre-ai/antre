// ── Shared identity RPC wrappers and validation ───────────────
//
// Used by page-settings.js and onboarding-view.js.

import { APP_NAME } from "./branding";
import { sendRpc } from "./helpers";

export interface IdentityFields {
	name?: string;
	emoji?: string;
	theme?: string;
	soul?: string;
	user_name?: string;
	user_timezone?: string;
}

import type { FieldErrors } from "./components/ui/form-errors";
import { t } from "./i18n";
import type { RpcResponse } from "./types/rpc";

interface UpdateIdentityOptions {
	agentId?: string;
}

/**
 * Validate identity fields before submission.
 */
export function validateIdentityFields(name: string, userName: string): FieldErrors {
	return {
		userName: userName.trim() ? null : t("onboarding:identityErrors.user"),
		name: name.trim() ? null : t("onboarding:identityErrors.agent"),
	};
}

/** The server calls an agent nobody named "antre", in lower case. */
export function agentDisplayName(name: string | undefined): string {
	return !name || name === APP_NAME.toLowerCase() ? APP_NAME : name;
}

/**
 * Update agent identity fields.
 */
export function updateIdentity(fields: IdentityFields, { agentId }: UpdateIdentityOptions = {}): Promise<RpcResponse> {
	if (!agentId) return sendRpc("agent.identity.update", fields);
	return sendRpc("agents.identity.update", { ...fields, agent_id: agentId });
}
