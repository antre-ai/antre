import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { refusalText } from "./providers/refusal";
import type { RpcResponse } from "./types";

interface OAuthStartPayload {
	alreadyAuthenticated?: boolean;
	authUrl?: string;
	deviceFlow?: boolean;
	verificationUriComplete?: string;
	verificationUri?: string;
	userCode?: string;
	account?: string | null;
	flow?: string;
}

export interface OAuthStartResult {
	status: "already" | "browser" | "device" | "error";
	authUrl?: string;
	verificationUrl?: string;
	userCode?: string;
	error?: string;
	/** Account the flow logs in, when it is for one. */
	account?: string;
	/** Id to ask `providers.oauth.status` how the flow ended. */
	flow?: string;
}

/** Log in a new account (`label`) or an existing one again (`account`). */
export type OAuthAccountTarget = { newAccount: true; label: string } | { account: string };

function normalizeOAuthStartResponse(res: RpcResponse<OAuthStartPayload> | null): OAuthStartResult {
	const payload = res?.payload;
	const ids = { account: payload?.account || undefined, flow: payload?.flow };

	if (res?.ok && payload?.alreadyAuthenticated) {
		return {
			status: "already",
		};
	}

	if (res?.ok && payload?.authUrl) {
		return {
			status: "browser",
			authUrl: payload.authUrl,
			...ids,
		};
	}

	if (res?.ok && payload?.deviceFlow) {
		const verificationUrl = payload.verificationUriComplete || payload.verificationUri;
		if (!(verificationUrl && payload.userCode)) {
			return {
				status: "error",
				error: t("providers:oauthCodeMissing"),
			};
		}
		return {
			status: "device",
			verificationUrl,
			userCode: payload.userCode,
			...ids,
		};
	}

	return {
		status: "error",
		error: refusalText(res, "providers:failedToStartOAuth"),
	};
}

export function startProviderOAuth(providerName: string, target?: OAuthAccountTarget): Promise<OAuthStartResult> {
	return sendRpc("providers.oauth.start", {
		provider: providerName,
		redirectUri: `${window.location.origin}/auth/callback`,
		...target,
	}).then((res) => normalizeOAuthStartResponse(res as RpcResponse<OAuthStartPayload>));
}

export function completeProviderOAuth(providerName: string, callback: string): Promise<RpcResponse> {
	return sendRpc("providers.oauth.complete", {
		provider: providerName,
		callback,
	});
}
