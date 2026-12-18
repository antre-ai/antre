// ── LLMs page: accounts of a provider ────────────────────────

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { completeProviderOAuth, type OAuthAccountTarget, startProviderOAuth } from "../../provider-oauth";
import { fetchProviders } from "./state";

export type AccountLimitReason = "rate_limit" | "quota" | "auth" | "billing";

export interface ProviderAccount {
	id: string;
	label: string;
	keyHint: string | null;
	baseUrl: string | null;
	/** `config` accounts come from antre.toml and cannot be edited here. */
	source: "store" | "config";
	limit: { reason: AccountLimitReason; until: number; resetKnown?: boolean; message: string } | null;
	/** An OAuth login (Codex, Copilot, Kimi Code) rather than an API key. */
	oauth?: boolean;
	/** Email or user name of the OAuth login, when known. */
	login?: string | null;
	/** False when an OAuth login has no tokens and needs logging in again. */
	loggedIn?: boolean;
}

/** Which kinds of accounts a provider takes. */
export interface AccountKinds {
	apiKeys: boolean;
	logins: boolean;
}

interface AccountsPayload extends Partial<AccountKinds> {
	provider: string;
	accounts: ProviderAccount[];
}

/** A login in progress for a provider's account. */
export interface AccountLogin {
	/** Account being logged in; empty until the server named it. */
	account: string;
	url?: string;
	code?: string;
	error?: string;
}

export interface AccountDraft {
	id?: string;
	label: string;
	apiKey: string;
	baseUrl: string;
}

export const providerAccounts = signal<Map<string, ProviderAccount[]>>(new Map());
export const accountErrors = signal<Map<string, string>>(new Map());
export const providerAccountKinds = signal<Map<string, AccountKinds>>(new Map());
export const accountLogins = signal<Map<string, AccountLogin>>(new Map());

const LOGIN_POLL_MS = 2000;
const LOGIN_POLL_ATTEMPTS = 90;
const loginTimers = new Map<string, ReturnType<typeof setInterval>>();

function setError(provider: string, message: string): void {
	const next = new Map(accountErrors.value);
	if (message) next.set(provider, message);
	else next.delete(provider);
	accountErrors.value = next;
}

export async function fetchAccounts(provider: string): Promise<void> {
	const res = await sendRpc<AccountsPayload>("providers.accounts.list", { provider });
	if (!(res?.ok && res.payload)) {
		setError(provider, res?.error?.message || t("providers:accounts.loadFailed"));
		return;
	}
	const next = new Map(providerAccounts.value);
	next.set(provider, res.payload.accounts);
	providerAccounts.value = next;
	const kinds = new Map(providerAccountKinds.value);
	kinds.set(provider, { apiKeys: res.payload.apiKeys ?? true, logins: res.payload.logins ?? false });
	providerAccountKinds.value = kinds;
}

async function afterChange(provider: string, ok: boolean, message: string | undefined): Promise<boolean> {
	if (!ok) {
		setError(provider, message || t("providers:accounts.saveFailed"));
		return false;
	}
	setError(provider, "");
	await Promise.all([fetchAccounts(provider), fetchModels(), fetchProviders()]);
	return true;
}

export async function saveAccount(provider: string, draft: AccountDraft): Promise<boolean> {
	const params: Record<string, string> = { provider, label: draft.label.trim(), baseUrl: draft.baseUrl.trim() };
	if (draft.id) params.id = draft.id;
	if (draft.apiKey.trim()) params.apiKey = draft.apiKey.trim();
	const res = await sendRpc("providers.accounts.save", params);
	return afterChange(provider, Boolean(res?.ok), res?.error?.message);
}

export async function removeAccount(provider: string, id: string): Promise<boolean> {
	const res = await sendRpc("providers.accounts.remove", { provider, id });
	return afterChange(provider, Boolean(res?.ok), res?.error?.message);
}

/** Move a stored account one place up (`-1`) or down (`1`). */
export async function moveAccount(provider: string, id: string, step: -1 | 1): Promise<boolean> {
	const ids = (providerAccounts.value.get(provider) || []).filter((a) => a.source === "store").map((a) => a.id);
	const from = ids.indexOf(id);
	const to = from + step;
	if (from < 0 || to < 0 || to >= ids.length) return false;
	ids.splice(to, 0, ...ids.splice(from, 1));
	const res = await sendRpc("providers.accounts.reorder", { provider, ids });
	return afterChange(provider, Boolean(res?.ok), res?.error?.message);
}

function setLogin(provider: string, login: AccountLogin | null): void {
	const next = new Map(accountLogins.value);
	if (login) next.set(provider, login);
	else next.delete(provider);
	accountLogins.value = next;
}

function stopLoginPolling(provider: string): void {
	const timer = loginTimers.get(provider);
	if (timer) clearInterval(timer);
	loginTimers.delete(provider);
}

/** Stop waiting for a provider's login and forget it. */
export function cancelAccountLogin(provider: string): void {
	stopLoginPolling(provider);
	setLogin(provider, null);
}

interface LoginStatusPayload {
	done?: boolean;
	authenticated?: boolean;
	error?: string | null;
}

function pollLogin(provider: string, flow: string): void {
	stopLoginPolling(provider);
	let attempts = 0;
	const timer = setInterval(() => {
		attempts++;
		if (attempts > LOGIN_POLL_ATTEMPTS) {
			stopLoginPolling(provider);
			const current = accountLogins.value.get(provider);
			setLogin(provider, { account: current?.account || "", error: t("providers:accounts.loginTimedOut") });
			return;
		}
		void sendRpc<LoginStatusPayload>("providers.oauth.status", { provider, flow }).then((res) => {
			const status = res?.ok ? res.payload : null;
			if (!status?.done) return;
			stopLoginPolling(provider);
			if (status.authenticated) {
				setLogin(provider, null);
				void afterChange(provider, true, undefined);
				return;
			}
			const current = accountLogins.value.get(provider);
			setLogin(provider, {
				account: current?.account || "",
				error: status.error || t("providers:accounts.loginFailed"),
			});
		});
	}, LOGIN_POLL_MS);
	loginTimers.set(provider, timer);
}

/** Start an OAuth login for a new account or to log an account in again. */
export async function startAccountLogin(provider: string, target: OAuthAccountTarget): Promise<void> {
	const account = "account" in target ? target.account : "";
	setLogin(provider, { account });
	const result = await startProviderOAuth(provider, target);
	if (result.status === "error" || !result.flow) {
		setLogin(provider, { account, error: result.error || t("providers:accounts.loginFailed") });
		return;
	}
	const named = result.account || account;
	if (result.status === "browser") {
		setLogin(provider, { account: named, url: result.authUrl });
		window.open(result.authUrl, "_blank");
	} else if (result.status === "device") {
		setLogin(provider, { account: named, url: result.verificationUrl, code: result.userCode });
	}
	pollLogin(provider, result.flow);
}

/** Finish a browser login by pasting the callback URL it landed on. */
export async function completeAccountLogin(provider: string, callback: string): Promise<boolean> {
	const res = await completeProviderOAuth(provider, callback);
	if (!res?.ok) {
		const current = accountLogins.value.get(provider);
		setLogin(provider, {
			...(current || { account: "" }),
			error: res?.error?.message || t("providers:accounts.loginFailed"),
		});
		return false;
	}
	cancelAccountLogin(provider);
	return afterChange(provider, true, undefined);
}
