// ── Provider accounts: wording of their status and limits ────

import { currentStatus, runningLimits } from "./account-choices";
import { t } from "./i18n";
import { formatResetTime } from "./pages/chat/provider-status";
import type {
	AccountLimit,
	AccountOrigin,
	AccountStatus,
	AutomaticMode,
	ProviderAccountSummary,
} from "./types/account";

/** "Weekly quota used up until 18:00". */
export function limitText(limit: AccountLimit): string {
	const time = formatResetTime(limit.until);
	const name = t(`providers:accounts.limitKind.${limit.kind}`);
	return t(limit.resetKnown ? "providers:accounts.limitUntil" : "providers:accounts.limitRetry", { limit: name, time });
}

interface AccountState {
	status: AccountStatus;
	limits?: AccountLimit[];
}

/** An account's status in a few words; with a limit, the one that ends last. */
export function accountStatusText(account: AccountState): string {
	const status = currentStatus(account);
	const [longest] = runningLimits(account.limits);
	if (status === "limited" && longest) return limitText(longest);
	return t(`providers:accounts.status.${status}`);
}

/** What Automatic does for this provider. */
export function automaticHint(mode: AutomaticMode): string {
	return t(`providers:accounts.automaticHint.${mode}`);
}

/** "ends in abcd"; empty without a key. */
export function keyHintText(hint: string | null | undefined): string {
	const end = hint?.replace(/^[….*•]+/, "") ?? "";
	return end ? t("providers:accounts.endsIn", { end }) : "";
}

/** Where an account is set: the file field, the variable or the other tool's file. */
export function originText(account: { origin: AccountOrigin; reference?: string | null }): string {
	const name = t(`providers:accounts.origin.${account.origin}`);
	if (!account.reference) return name;
	return t("providers:accounts.originAt", { origin: name, reference: account.reference });
}

/** Whether it waits for a login and not for a key: one that is added here is stored with its key. */
export function isLoggedOut({ status, origin, login }: ProviderAccountSummary): boolean {
	return status === "missing" && (origin === "ui" || !!login);
}

/** One line for the account in use: name, origin, key or login, status. */
export function accountSummary(account: ProviderAccountSummary): string {
	const login = account.login === account.label ? "" : account.login;
	const status = isLoggedOut(account) ? t("providers:accounts.notLoggedIn") : accountStatusText(account);
	return [account.label, originText(account), login || keyHintText(account.keyHint), status]
		.filter(Boolean)
		.join(" · ");
}
