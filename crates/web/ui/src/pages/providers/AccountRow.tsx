import { Fragment, type VNode } from "preact";
import { accountLabel, currentStatus, runningLimits } from "../../account-choices";
import { keyHintText, limitText, originText } from "../../account-format";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Switch } from "../../components/ui/Checkbox";
import { RowFailure } from "../../components/ui/Failures";
import { IconButton } from "../../components/ui/IconButton";
import { ListRow } from "../../components/ui/List";
import { confirmAction } from "../../confirm";
import { t } from "../../i18n";
import type { AccountStatus, ProviderAccount } from "../../types/account";
import { AccountForm } from "./AccountForms";
import {
	accountRefusals,
	movedAccounts,
	removeAccount,
	reorderAccounts,
	retryLimitedAccount,
	setAccountEnabled,
	startAccountLogin,
} from "./accounts";
import { UnlockVaultLink } from "./UnlockVaultLink";

const STATUS_TONE: Record<AccountStatus, Tone> = {
	ready: "ok",
	limited: "warn",
	disabled: "neutral",
	missing: "error",
	locked: "warn",
	ignored: "warn",
};

function StatusBadge({ account }: { account: ProviderAccount }): VNode {
	const status = currentStatus(account);
	const loggedOut = status === "missing" && account.credential === "oauth";
	return (
		<Badge
			size="sm"
			tone={STATUS_TONE[status]}
			icon={status === "limited" ? "clock" : undefined}
			data-testid="provider-account-status"
			data-status={status}
		>
			{loggedOut ? t("providers:accounts.notLoggedIn") : t(`providers:accounts.status.${status}`)}
		</Badge>
	);
}

/** Lines of text and not badges: with the date they are too long for a phone. Each with what the provider said. */
function LimitNotes({ account }: { account: ProviderAccount }): VNode {
	const limits = currentStatus(account) === "limited" ? runningLimits(account.limits) : [];
	return (
		<>
			{limits.map((limit) => (
				<Fragment key={limit.kind}>
					<div className="text-state-warn" data-testid="provider-account-limit">
						{limitText(limit)}
					</div>
					{limit.message ? <div data-testid="provider-account-limit-message">{limit.message}</div> : null}
				</Fragment>
			))}
		</>
	);
}

/** What the badge cannot say: why an account is not used, and how to fix it. */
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
				<div key={note} data-testid="provider-account-note">
					{note}
				</div>
			))}
			{account.status === "locked" ? (
				<div data-testid="provider-account-note">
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
	editing: boolean;
	/** Opens or closes the form. */
	onEdit: (open: boolean) => void;
}

function AccountActions({ provider, account, accounts, editing, onEdit }: AccountRowProps): VNode | null {
	const name = accountLabel(account);
	const canLogin = account.credential === "oauth" && (account.origin === "ui" || account.origin === "config");
	const relogin = canLogin ? (
		<IconButton
			icon="user"
			label={t("providers:accounts.relogin", { name })}
			onClick={() => void startAccountLogin(provider, { account: account.id })}
			testId="provider-account-relogin"
		/>
	) : null;
	const retry =
		currentStatus(account) === "limited" ? (
			<IconButton
				icon="refresh"
				label={t("providers:accounts.retryLimit", { name })}
				onClick={() => void retryLimitedAccount(provider, account.id)}
				testId="provider-account-retry"
			/>
		) : null;
	if (account.readOnly)
		return (
			<>
				{retry}
				{relogin}
			</>
		);
	const up = movedAccounts(accounts, account.id, -1);
	const down = movedAccounts(accounts, account.id, 1);

	async function onRemove(): Promise<void> {
		const yes = await confirmAction({
			title: t("providers:accounts.removeConfirm", { name }),
			text: t("providers:accounts.removeConfirmText"),
			confirmLabel: t("providers:accounts.removeConfirmLabel"),
			tone: "danger",
		});
		if (yes) void removeAccount(provider, account.id);
	}

	return (
		<>
			{up || down ? (
				<>
					<IconButton
						icon="chevron-up"
						label={t("providers:accounts.moveUp", { name })}
						disabled={!up}
						onClick={() => up && void reorderAccounts(provider, account.id, up)}
						testId="provider-account-up"
					/>
					<IconButton
						icon="chevron-down"
						label={t("providers:accounts.moveDown", { name })}
						disabled={!down}
						onClick={() => down && void reorderAccounts(provider, account.id, down)}
						testId="provider-account-down"
					/>
				</>
			) : null}
			{retry}
			{relogin}
			<IconButton
				icon="edit"
				label={t("providers:accounts.edit", { name })}
				expanded={editing}
				onClick={() => onEdit(!editing)}
				testId="provider-account-edit"
			/>
			<IconButton
				icon="trash"
				tone="danger"
				label={t("providers:accounts.remove", { name })}
				onClick={() => void onRemove()}
				testId="provider-account-remove"
			/>
			<Switch
				hideLabel
				label={t(account.enabled ? "providers:accounts.disable" : "providers:accounts.enable", { name })}
				checked={account.enabled}
				onChange={(enabled) => void setAccountEnabled(provider, account.id, enabled)}
			/>
		</>
	);
}

export function AccountRow(props: AccountRowProps): VNode {
	const { provider, account, editing, onEdit } = props;
	const origin = account.origin === "ui" ? "" : originText(account);
	const login = account.login === account.label ? null : account.login;
	const details = [origin, login, keyHintText(account.keyHint), account.endpoint].filter(Boolean);
	const refusal = accountRefusals.value.get(provider);
	return (
		<ListRow
			data-testid="provider-account"
			data-account-id={account.id}
			data-status={currentStatus(account)}
			title={accountLabel(account)}
			badges={
				<>
					{account.standby ? (
						<Badge size="sm" outline>
							{t("providers:accounts.standby")}
						</Badge>
					) : null}
					<StatusBadge account={account} />
				</>
			}
			meta={
				<>
					<div data-testid="provider-account-detail">{details.join(" · ")}</div>
					<LimitNotes account={account} />
					<AccountNotes account={account} />
				</>
			}
			error={refusal?.row === account.id ? <RowFailure>{refusal.message}</RowFailure> : null}
			actions={<AccountActions {...props} />}
		>
			{editing ? (
				<AccountForm
					provider={provider}
					initial={{
						id: account.id,
						label: account.label,
						apiKey: "",
						baseUrl: account.endpoint || "",
						standby: account.standby,
						oauth: account.credential === "oauth",
					}}
					onDone={() => onEdit(false)}
				/>
			) : null}
		</ListRow>
	);
}
