// ── LLMs page: one account of a provider ─────────────────────

import type { VNode } from "preact";
import { accountLabel, currentStatus, runningLimits } from "../../account-choices";
import { keyHintText, limitText, originText } from "../../account-format";
import { IconButton } from "../../components/ui/IconButton";
import { confirmAction } from "../../confirm";
import { t } from "../../i18n";
import type { AccountStatus, ProviderAccount } from "../../types/account";
import { movedAccounts, removeAccount, reorderAccounts, setAccountEnabled, startAccountLogin } from "./accounts";
import { UnlockVaultLink } from "./UnlockVaultLink";

const STATUS_TONE: Record<AccountStatus, string> = {
	ready: "an-badge--ok",
	limited: "an-badge--warn",
	disabled: "",
	missing: "an-badge--error",
	locked: "an-badge--warn",
	ignored: "an-badge--warn",
};

function StatusBadges({ account }: { account: ProviderAccount }): VNode {
	const limits = runningLimits(account.limits);
	const status = currentStatus(account);
	if (status === "limited" && limits.length > 0) {
		return (
			<>
				{limits.map((limit) => (
					<span
						key={limit.kind}
						className="an-badge an-badge--warn"
						data-testid="provider-account-limit"
						title={limit.message}
					>
						<span className="an-i an-i-clock an-i--sm" aria-hidden="true" />
						{limitText(limit)}
					</span>
				))}
			</>
		);
	}
	const loggedOut = status === "missing" && account.credential === "oauth";
	return (
		<span className={`an-badge ${STATUS_TONE[status]}`} data-testid="provider-account-status" data-status={status}>
			{loggedOut ? t("providers:accounts.notLoggedIn") : t(`providers:accounts.status.${status}`)}
		</span>
	);
}

/** What the badges cannot say: why an account is not used, and how to fix it. */
function AccountNotes({ account }: { account: ProviderAccount }): VNode {
	const notes = [
		account.standby ? t("providers:accounts.standbyHint") : "",
		account.status === "ignored" ? t("providers:accounts.ignoredHint") : "",
		account.status === "missing" && account.origin === "env" ? t("providers:accounts.missingVariable") : "",
		account.protection === "plain" ? t("providers:accounts.plainHint") : "",
	].filter(Boolean);
	return (
		<>
			{notes.map((note) => (
				<div key={note} className="an-item__sub" data-testid="provider-account-note">
					{note}
				</div>
			))}
			{account.status === "locked" ? (
				<div className="an-item__sub" data-testid="provider-account-note">
					{t("providers:accounts.lockedHint")} <UnlockVaultLink />
				</div>
			) : null}
		</>
	);
}

interface AccountRowProps {
	provider: string;
	account: ProviderAccount;
	/** Every account of the provider, in order. */
	accounts: ProviderAccount[];
	onEdit: () => void;
}

function AccountActions({ provider, account, accounts, onEdit }: AccountRowProps): VNode | null {
	const name = accountLabel(account);
	const canLogin = account.credential === "oauth" && (account.origin === "ui" || account.origin === "config");
	const relogin = canLogin ? (
		<IconButton
			icon="refresh"
			label={t("providers:accounts.relogin", { name })}
			onClick={() => void startAccountLogin(provider, { account: account.id })}
			testId="provider-account-relogin"
		/>
	) : null;
	if (account.readOnly) return relogin;
	const up = movedAccounts(accounts, account.id, -1);
	const down = movedAccounts(accounts, account.id, 1);
	const toggle = t(account.enabled ? "providers:accounts.disable" : "providers:accounts.enable", { name });

	function onRemove(): void {
		void confirmAction({
			title: t("providers:accounts.removeConfirm", { name }),
			confirmLabel: t("providers:accounts.removeConfirmLabel"),
			tone: "danger",
		}).then((yes) => {
			if (yes) void removeAccount(provider, account.id);
		});
	}

	return (
		<div className="ml-auto flex items-center gap-1">
			{up || down ? (
				<>
					<IconButton
						icon="arrow-up"
						label={t("providers:accounts.moveUp", { name })}
						disabled={!up}
						onClick={() => up && void reorderAccounts(provider, up)}
						testId="provider-account-up"
					/>
					<IconButton
						icon="chevron-down"
						label={t("providers:accounts.moveDown", { name })}
						disabled={!down}
						onClick={() => down && void reorderAccounts(provider, down)}
						testId="provider-account-down"
					/>
				</>
			) : null}
			{relogin}
			<IconButton
				icon="edit"
				label={t("providers:accounts.edit", { name })}
				onClick={onEdit}
				testId="provider-account-edit"
			/>
			<IconButton
				icon="trash"
				tone="danger"
				label={t("providers:accounts.remove", { name })}
				onClick={onRemove}
				testId="provider-account-remove"
			/>
			<button
				type="button"
				role="switch"
				className={`an-switch${account.enabled ? " is-on" : ""}`}
				aria-checked={account.enabled}
				aria-label={toggle}
				title={toggle}
				onClick={() => void setAccountEnabled(provider, account.id, !account.enabled)}
			/>
		</div>
	);
}

export function AccountRow(props: AccountRowProps): VNode {
	const { account } = props;
	const origin = account.origin === "ui" ? "" : originText(account);
	const login = account.login === account.label ? null : account.login;
	const details = [origin, login, keyHintText(account.keyHint), account.endpoint].filter(Boolean);
	return (
		<div
			className="an-item providers-account"
			data-testid="provider-account"
			data-account-id={account.id}
			data-status={currentStatus(account)}
		>
			<div className="grow min-w-0 basis-60">
				<div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
					<span className="an-item__title truncate">{accountLabel(account)}</span>
					{account.standby ? (
						<span className="an-badge an-badge--outline">{t("providers:accounts.standby")}</span>
					) : null}
					<StatusBadges account={account} />
				</div>
				<div className="an-item__sub wrap-anywhere" data-testid="provider-account-detail">
					{details.join(" · ")}
				</div>
				<AccountNotes account={account} />
			</div>
			<AccountActions {...props} />
		</div>
	);
}
