// Accounts of a provider: what the server holds, and the calls that change it.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { completeProviderOAuth, type OAuthAccountTarget, startProviderOAuth } from "../../provider-oauth";
import type { RpcResponse } from "../../types";
import type { AutomaticMode, KeyFiles, ProviderAccount } from "../../types/account";
import { fetchProviders } from "./state";

/** Everything the server answers about a provider's accounts. */
export interface AccountsInfo {
	provider: string;
	automatic: AutomaticMode;
	/** Set in antre.toml, so not editable here. */
	automaticReadOnly: boolean;
	/** Which kinds of accounts the provider takes. */
	apiKeys: boolean;
	logins: boolean;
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
	standby: boolean;
	/** A login: its key and endpoint are not typed here. */
	oauth?: boolean;
}

export const providerAccounts = signal<Map<string, AccountsInfo>>(new Map());
export const accountErrors = signal<Map<string, string>>(new Map());
export const keyFiles = signal<KeyFiles>({ paths: [], pendingImport: null });
export const accountLogins = signal<Map<string, AccountLogin>>(new Map());

const LOGIN_POLL_MS = 2000;
const LOGIN_POLL_ATTEMPTS = 90;
const loginTimers = new Map<string, ReturnType<typeof setInterval>>();

/** The server's own reason: a generic translation would not say which account or field is wrong. */
function refusal(res: RpcResponse | null | undefined): string {
	return res?.error?.serverMessage || res?.error?.message || "";
}

function setError(provider: string, message: string): void {
	const next = new Map(accountErrors.value);
	if (message) next.set(provider, message);
	else next.delete(provider);
	accountErrors.value = next;
}

export async function fetchAccounts(provider: string): Promise<void> {
	const res = await sendRpc<AccountsInfo>("providers.accounts.list", { provider });
	if (!(res?.ok && res.payload)) {
		setError(provider, refusal(res) || t("providers:accounts.loadFailed"));
		return;
	}
	const next = new Map(providerAccounts.value);
	next.set(provider, res.payload);
	providerAccounts.value = next;
}

/** Reload the providers whose accounts were shown; a change can come from anywhere. */
export function refreshLoadedAccounts(): void {
	for (const provider of providerAccounts.value.keys()) void fetchAccounts(provider);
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
	const params: Record<string, string | boolean> = { provider, label: draft.label.trim(), standby: draft.standby };
	if (!draft.oauth) params.baseUrl = draft.baseUrl.trim();
	if (draft.id) params.id = draft.id;
	if (draft.apiKey.trim()) params.apiKey = draft.apiKey.trim();
	const res = await sendRpc("providers.accounts.save", params);
	return afterChange(provider, Boolean(res?.ok), refusal(res));
}

export async function setAccountEnabled(provider: string, id: string, enabled: boolean): Promise<boolean> {
	const res = await sendRpc("providers.accounts.save", { provider, id, enabled });
	return afterChange(provider, Boolean(res?.ok), refusal(res));
}

export async function setAutomatic(provider: string, automatic: AutomaticMode): Promise<boolean> {
	const res = await sendRpc("providers.accounts.automatic", { provider, automatic });
	return afterChange(provider, Boolean(res?.ok), refusal(res));
}

export async function removeAccount(provider: string, id: string): Promise<boolean> {
	const res = await sendRpc("providers.accounts.remove", { provider, id });
	return afterChange(provider, Boolean(res?.ok), refusal(res));
}

/**
 * The order after moving an account one place up (`-1`) or down (`1`), or null
 * when it cannot: files come first and standby accounts stay last.
 */
export function movedAccounts(accounts: ProviderAccount[], id: string, step: -1 | 1): string[] | null {
	const own = accounts.filter((account) => account.origin === "ui");
	const from = own.findIndex((account) => account.id === id);
	const other = own[from + step];
	if (from < 0 || !other || other.standby !== own[from].standby) return null;
	const ids = own.map((account) => account.id);
	ids.splice(from + step, 0, ...ids.splice(from, 1));
	return ids;
}

export async function reorderAccounts(provider: string, ids: string[]): Promise<boolean> {
	const res = await sendRpc("providers.accounts.reorder", { provider, ids });
	return afterChange(provider, Boolean(res?.ok), refusal(res));
}

export async function fetchKeyFiles(): Promise<void> {
	const res = await sendRpc<Partial<KeyFiles>>("providers.accounts.backups", {});
	if (!res?.ok) return;
	keyFiles.value = { paths: res.payload?.paths ?? [], pendingImport: res.payload?.pendingImport ?? null };
}

/** Delete the plain-text backups; returns the error to show, empty when done. */
export async function deleteKeyBackups(): Promise<string> {
	const res = await sendRpc("providers.accounts.delete_backups", {});
	await fetchKeyFiles();
	return res?.ok ? "" : refusal(res) || t("providers:backups.deleteFailed");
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
