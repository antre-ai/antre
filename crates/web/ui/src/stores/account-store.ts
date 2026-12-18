// ── Account store (signal-based) ─────────────────────────────
//
// The accounts that can be chosen, per provider. The server lists only
// providers with several accounts, so a provider's presence here is what
// decides whether accounts are mentioned anywhere outside Settings.

import { signal } from "@preact/signals";
import {
	accountLabel,
	type ChoicesByProvider,
	findAccount,
	keepAccount as keepAccountFor,
	providerInModelId,
} from "../account-choices";
import { sendRpc } from "../helpers";
import type { AccountRef, ProviderAccountChoices } from "../types/account";
import { getById, parseReasoningSuffix } from "./model-store";

export const accountChoices = signal<ChoicesByProvider>({});

interface ChoicesPayload {
	providers?: ChoicesByProvider;
}

let latestFetch = 0;

export async function fetchAccountChoices(): Promise<void> {
	const fetchId = ++latestFetch;
	const res = await sendRpc<ChoicesPayload>("providers.accounts.choices", {});
	if (fetchId !== latestFetch || !res?.ok) return;
	accountChoices.value = res.payload?.providers ?? {};
}

/** The provider of a model id, or null when the id does not tell. */
export function providerOfModel(modelId: string | null | undefined): string | null {
	if (!modelId) return null;
	const { baseId } = parseReasoningSuffix(modelId);
	return getById(baseId)?.provider || providerInModelId(baseId);
}

/** A provider's accounts when there is a choice to make, else undefined. */
export function choicesFor(provider: string | null | undefined): ProviderAccountChoices | undefined {
	const choices = provider ? accountChoices.value[provider] : undefined;
	return choices && choices.accounts.length > 1 ? choices : undefined;
}

/** The account to keep when `previousModel` becomes `nextModel`. */
export function keepAccount(previousModel: string, nextModel: string, account: string): string {
	if (!nextModel) return "";
	return keepAccountFor({
		account,
		from: providerOfModel(previousModel),
		to: providerOfModel(nextModel),
		choices: accountChoices.value,
	});
}

/** An account's name to show next to its provider; empty when the provider has only one. */
export function shownAccount(
	provider: string | null | undefined,
	account: AccountRef | { id?: string; label?: string } | null | undefined,
): string {
	const choices = choicesFor(provider);
	if (!(choices && account)) return "";
	// The name recorded with an old reply stays readable after a deletion.
	return accountLabel(account) || accountLabel(findAccount(choices, account.id) ?? {});
}

/** "kimi-code · Work", or the provider alone when it has one account. */
export function providerWithAccount(provider: string, account: Parameters<typeof shownAccount>[1]): string {
	const name = shownAccount(provider, account);
	return name ? `${provider} · ${name}` : provider;
}
