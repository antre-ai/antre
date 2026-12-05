// ── LLMs page: accounts of a provider ────────────────────────

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { fetchProviders } from "./state";

export type AccountLimitReason = "rate_limit" | "quota" | "auth" | "billing";

export interface ProviderAccount {
	id: string;
	label: string;
	keyHint: string | null;
	baseUrl: string | null;
	/** `config` accounts come from antre.toml and cannot be edited here. */
	source: "store" | "config";
	limit: { reason: AccountLimitReason; until: number; message: string } | null;
}

interface AccountsPayload {
	provider: string;
	accounts: ProviderAccount[];
}

export interface AccountDraft {
	id?: string;
	label: string;
	apiKey: string;
	baseUrl: string;
}

export const providerAccounts = signal<Map<string, ProviderAccount[]>>(new Map());
export const accountErrors = signal<Map<string, string>>(new Map());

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
