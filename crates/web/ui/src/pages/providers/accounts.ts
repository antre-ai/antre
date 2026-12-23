// Accounts of a provider: what the server holds, and the calls that change it.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { completeProviderOAuth, type OAuthAccountTarget, startProviderOAuth } from "../../provider-oauth";
import { reasonOf } from "../../refusal";
import type { RpcResponse } from "../../types";
import type { AutomaticMode, KeyFiles, ProviderAccount } from "../../types/account";
import { changed, fetchProviders } from "./state";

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

/** A change the server refused, shown in the row it was made in. */
export interface AccountRefusal {
	/** An account id, or `AUTOMATIC_ROW`. */
	row: string;
	message: string;
}

/** The row of what Automatic does (account ids never start with `:`). */
export const AUTOMATIC_ROW = ":automatic";

export const providerAccounts = signal<Map<string, AccountsInfo>>(new Map());
/** Why the accounts of a provider could not be read. */
export const accountLoadErrors = signal<Map<string, string>>(new Map());
export const accountRefusals = signal<Map<string, AccountRefusal>>(new Map());
export const keyFiles = signal<KeyFiles>({ paths: [], pendingImport: null });
export const accountLogins = signal<Map<string, AccountLogin>>(new Map());

const LOGIN_POLL_MS = 2000;
const LOGIN_POLL_ATTEMPTS = 90;
const loginTimers = new Map<string, ReturnType<typeof setInterval>>();

export async function fetchAccounts(provider: string): Promise<void> {
	const res = await sendRpc<AccountsInfo>("providers.accounts.list", { provider });
	const info = (res?.ok && res.payload) || null;
	accountLoadErrors.value = changed(
		accountLoadErrors.value,
		provider,
		info ? null : reasonOf(res?.error, t("providers:accounts.loadFailed")),
	);
	if (info) providerAccounts.value = changed(providerAccounts.value, provider, info);
}

/** Reload the providers whose accounts were shown; a change can come from anywhere. */
export function refreshLoadedAccounts(): void {
	for (const provider of providerAccounts.value.keys()) void fetchAccounts(provider);
}

async function showChange(provider: string): Promise<void> {
	accountRefusals.value = changed(accountRefusals.value, provider, null);
	await Promise.all([fetchAccounts(provider), fetchModels(), fetchProviders()]);
}

/** A change made in a row, which says there when it was refused. */
async function afterChange(provider: string, row: string, res: RpcResponse | null | undefined): Promise<boolean> {
	if (!res?.ok) {
		const message = reasonOf(res?.error, t("providers:accounts.saveFailed"));
		accountRefusals.value = changed(accountRefusals.value, provider, { row, message });
		return false;
	}
	await showChange(provider);
	return true;
}

/** Returns the error to show in the form, empty when done. */
export async function saveAccount(provider: string, draft: AccountDraft): Promise<string> {
	const params: Record<string, string | boolean> = { provider, label: draft.label.trim(), standby: draft.standby };
	if (!draft.oauth) params.baseUrl = draft.baseUrl.trim();
	if (draft.id) params.id = draft.id;
	if (draft.apiKey.trim()) params.apiKey = draft.apiKey.trim();
	const res = await sendRpc("providers.accounts.save", params);
	if (!res?.ok) return reasonOf(res?.error, t("providers:accounts.saveFailed"));
	await showChange(provider);
	return "";
}

export async function setAccountEnabled(provider: string, id: string, enabled: boolean): Promise<boolean> {
	const res = await sendRpc("providers.accounts.save", { provider, id, enabled });
	return afterChange(provider, id, res);
}

export async function setAutomatic(provider: string, automatic: AutomaticMode): Promise<boolean> {
	const res = await sendRpc("providers.accounts.automatic", { provider, automatic });
	return afterChange(provider, AUTOMATIC_ROW, res);
}

/** Forget the limits of an account so that the next call tries it. */
export async function retryLimitedAccount(provider: string, id: string): Promise<boolean> {
	const res = await sendRpc("providers.accounts.clear_limits", { provider, id });
	return afterChange(provider, id, res);
}

export async function removeAccount(provider: string, id: string): Promise<boolean> {
	const res = await sendRpc("providers.accounts.remove", { provider, id });
	return afterChange(provider, id, res);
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

/** `id` is the account that was moved in `ids`. */
export async function reorderAccounts(provider: string, id: string, ids: string[]): Promise<boolean> {
	const res = await sendRpc("providers.accounts.reorder", { provider, ids });
	return afterChange(provider, id, res);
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
	return res?.ok ? "" : reasonOf(res?.error, t("providers:backups.deleteFailed"));
}

function setLogin(provider: string, login: AccountLogin | null): void {
	accountLogins.value = changed(accountLogins.value, provider, login);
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
				void showChange(provider);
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

/** Finish a browser login by pasting the callback URL it landed on. Returns the error to show, empty when done. */
export async function completeAccountLogin(provider: string, callback: string): Promise<string> {
	const res = await completeProviderOAuth(provider, callback);
	if (!res?.ok) return reasonOf(res?.error, t("providers:accounts.loginFailed"));
	cancelAccountLogin(provider);
	await showChange(provider);
	return "";
}
