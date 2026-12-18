// ── Provider accounts: choosing one, without state ───────────

import type { AccountChoice, AccountLimit, AccountRef, AccountStatus, ProviderAccountChoices } from "./types/account";

/** The word `/model` takes to leave the account on Automatic. */
export const AUTO_ACCOUNT = "auto-account";

export type ChoicesByProvider = Record<string, ProviderAccountChoices>;

/** How a saved choice names an account: files use the slug, the database the id. */
export type AccountValueKind = "id" | "slug";

export function accountLabel(account: { label?: string | null; slug?: string }): string {
	return account.label || account.slug || "";
}

/** Limits still running, the one that ends last first. */
export function runningLimits(limits: AccountLimit[] | undefined, now: number = Date.now()): AccountLimit[] {
	return (limits ?? []).filter((limit) => limit.until > now).sort((a, b) => b.until - a.until);
}

/** The status now: a limit the server reported earlier may be over. */
export function currentStatus(
	account: { status: AccountStatus; limits?: AccountLimit[] },
	now: number = Date.now(),
): AccountStatus {
	if (account.status !== "limited" || !account.limits?.length) return account.status;
	return runningLimits(account.limits, now).length > 0 ? "limited" : "ready";
}

export function findAccount(
	choices: ProviderAccountChoices | undefined,
	reference: string | null | undefined,
): AccountChoice | null {
	if (!(choices && reference)) return null;
	return choices.accounts.find((account) => account.id === reference || account.slug === reference) ?? null;
}

/** `kimi-code` in `kimi-code::k3`; null when the model does not name its provider. */
export function providerInModelId(modelId: string): string | null {
	const end = modelId.indexOf("::");
	return end > 0 ? modelId.slice(0, end) : null;
}

interface KeepAccountParams {
	account: string;
	/** Provider of the model before the change; null when unknown. */
	from: string | null;
	/** Provider of the new model; null when unknown. */
	to: string | null;
	choices: ChoicesByProvider;
}

/** The account to keep after a model change: an account belongs to one provider. */
export function keepAccount({ account, from, to, choices }: KeepAccountParams): string {
	if (!account || to === null || from === to) return account;
	if (from !== null) return "";
	return findAccount(choices[to], account) ? account : "";
}

export interface ModelCommandAccount {
	/** What names the model; empty when only the account is asked for. */
	model: string;
	/** An account name as typed, or `auto-account`; null when none was given. */
	account: string | null;
}

/** Whether a typed word names this account. */
export function namesAccount(account: AccountRef, word: string): boolean {
	const wanted = word.toLowerCase();
	return (
		account.id.toLowerCase() === wanted ||
		account.slug.toLowerCase() === wanted ||
		account.label.toLowerCase() === wanted
	);
}

/**
 * Split `/model kimi-code::k3 work`. Model names may hold spaces, so the last
 * words are an account only when one is called that, or after a full model id.
 */
export function splitModelCommand(args: string, choices: ChoicesByProvider): ModelCommandAccount {
	const query = args.trim();
	if (query.toLowerCase() === AUTO_ACCOUNT) return { model: "", account: AUTO_ACCOUNT };
	const accounts = Object.values(choices).flatMap((provider) => provider.accounts);
	const fullId = /^\S+::\S+\s+(.+)$/.exec(query);
	if (fullId) return { model: query.slice(0, query.indexOf(" ")), account: fullId[1].trim() };
	for (let space = query.indexOf(" "); space > 0; space = query.indexOf(" ", space + 1)) {
		const word = query.slice(space + 1).trim();
		if (word.toLowerCase() === AUTO_ACCOUNT || accounts.some((account) => namesAccount(account, word))) {
			return { model: query.slice(0, space).trim(), account: word };
		}
	}
	return { model: query, account: null };
}
