// ── Provider account types ───────────────────────────────────
//
// Mirror the `providers.accounts.*` RPC answers. An account is who Antre
// calls a provider as; `acc_…` ids are stored, slugs are what files name.

export type AccountStatus = "ready" | "limited" | "disabled" | "missing" | "locked" | "ignored";

export type AccountLimitKind =
	| "rate_limit"
	| "quota_5h"
	| "quota_daily"
	| "quota_weekly"
	| "quota_monthly"
	| "quota_unknown"
	| "auth"
	| "billing";

export interface AccountLimit {
	kind: AccountLimitKind;
	/** Epoch milliseconds of the reset, or of the next try when it is not known. */
	until: number;
	resetKnown: boolean;
	message: string;
}

export type AutomaticMode = "rotate" | "first";

export type AccountOrigin = "ui" | "config" | "env" | "external";

/** The account an answer, a refusal or a quota wait is about. */
export interface AccountRef {
	id: string;
	slug: string;
	label: string;
}

export interface AccountChoice extends AccountRef {
	status: AccountStatus;
	limits: AccountLimit[];
}

/** What can be chosen for one provider. Only sent for providers with several accounts. */
export interface ProviderAccountChoices {
	automatic: AutomaticMode;
	accounts: AccountChoice[];
}

/** One account in Settings › Models and providers. */
export interface ProviderAccount extends AccountChoice {
	credential: "api_key" | "setup_token" | "oauth" | "none";
	origin: AccountOrigin;
	/** Where a file, variable or external account is set. */
	reference: string | null;
	keyHint: string | null;
	login: string | null;
	endpoint: string | null;
	standby: boolean;
	enabled: boolean;
	readOnly: boolean;
	protection: "plain" | "vault" | null;
}

/** Why the keys saved by an earlier version are not in the database yet. */
export type PendingImport = { reason: "vault_locked" } | { reason: "failed"; detail: string };

/** The `providers.accounts.backups` answer. */
export interface KeyFiles {
	/** Files that still hold keys in plain text, left by the move to the database. */
	paths: string[];
	pendingImport: PendingImport | null;
}

/** The account a provider is using, on its collapsed row. */
export interface ProviderAccountSummary {
	label: string;
	origin: AccountOrigin;
	keyHint: string | null;
	login: string | null;
	status: AccountStatus;
	reason?: string | null;
	protection: "plain" | "vault" | null;
}
