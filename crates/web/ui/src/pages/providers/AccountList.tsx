// ── LLMs page: a provider's accounts ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { IconButton } from "../../components/IconButton";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { requestConfirm } from "../../ui";
import {
	type AccountDraft,
	type AccountLogin,
	accountErrors,
	accountLogins,
	cancelAccountLogin,
	completeAccountLogin,
	fetchAccounts,
	moveAccount,
	type ProviderAccount,
	providerAccountKinds,
	providerAccounts,
	removeAccount,
	saveAccount,
	startAccountLogin,
} from "./accounts";
import type { ProviderGroup } from "./state";

function limitTime(until: number): string {
	const date = new Date(until);
	const sameDay = date.toDateString() === new Date().toDateString();
	return sameDay
		? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
		: date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

interface AccountFormProps {
	provider: string;
	initial: AccountDraft;
	/** An OAuth login: only its name can change here. */
	oauth?: boolean;
	onDone: () => void;
}

function AccountForm({ provider, initial, oauth = false, onDone }: AccountFormProps): VNode {
	const [draft, setDraft] = useState<AccountDraft>(initial);
	const [busy, setBusy] = useState(false);
	const isNew = !initial.id;
	const canSave = !busy && (isNew ? draft.apiKey.trim() !== "" : true);

	async function submit(event: Event): Promise<void> {
		event.preventDefault();
		if (!canSave) return;
		setBusy(true);
		const ok = await saveAccount(provider, draft);
		setBusy(false);
		if (ok) onDone();
	}

	return (
		<form className="an-item flex-wrap gap-2" data-testid="provider-account-form" onSubmit={(e) => void submit(e)}>
			<input
				className="an-input an-grow"
				aria-label={t("providers:accounts.label")}
				placeholder={t("providers:accounts.labelPlaceholder")}
				value={draft.label}
				onInput={(e) => setDraft({ ...draft, label: targetValue(e) })}
			/>
			{oauth ? null : (
				<input
					className="an-input an-grow"
					type="password"
					autoComplete="off"
					aria-label={t("providers:accounts.apiKey")}
					placeholder={isNew ? t("providers:accounts.apiKey") : t("providers:accounts.apiKeyKeep")}
					value={draft.apiKey}
					onInput={(e) => setDraft({ ...draft, apiKey: targetValue(e) })}
				/>
			)}
			{oauth ? null : (
				<input
					className="an-input an-grow"
					aria-label={t("providers:accounts.baseUrl")}
					placeholder={t("providers:accounts.baseUrlPlaceholder")}
					value={draft.baseUrl}
					onInput={(e) => setDraft({ ...draft, baseUrl: targetValue(e) })}
				/>
			)}
			<button type="submit" className="an-btn an-btn--primary an-btn--sm" disabled={!canSave}>
				{t("providers:accounts.save")}
			</button>
			<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={onDone}>
				{t("common:actions.cancel")}
			</button>
		</form>
	);
}

interface LoginFormProps {
	provider: string;
	onDone: () => void;
}

/** Name a new account, then start its OAuth login. */
function LoginForm({ provider, onDone }: LoginFormProps): VNode {
	const [label, setLabel] = useState("");
	function submit(event: Event): void {
		event.preventDefault();
		void startAccountLogin(provider, { newAccount: true, label: label.trim() });
		onDone();
	}
	return (
		<form className="an-item flex-wrap gap-2" data-testid="provider-login-form" onSubmit={submit}>
			<input
				className="an-input an-grow"
				aria-label={t("providers:accounts.label")}
				placeholder={t("providers:accounts.labelPlaceholder")}
				value={label}
				onInput={(e) => setLabel(targetValue(e))}
			/>
			<button type="submit" className="an-btn an-btn--primary an-btn--sm">
				{t("providers:accounts.loginStart")}
			</button>
			<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={onDone}>
				{t("common:actions.cancel")}
			</button>
		</form>
	);
}

interface LoginProgressProps {
	provider: string;
	login: AccountLogin;
}

/** Where a login stands: the page or code to use, a callback to paste, or why it failed. */
function LoginProgress({ provider, login }: LoginProgressProps): VNode {
	const [callback, setCallback] = useState("");
	const waiting = !login.error;
	function submit(event: Event): void {
		event.preventDefault();
		if (callback.trim()) void completeAccountLogin(provider, callback.trim());
	}
	return (
		<div className="an-item flex-wrap gap-2" data-testid="provider-login-progress" role="status">
			<div className="an-grow min-w-0">
				<div className={waiting ? "an-item__title" : "an-item__title text-state-error"}>
					{waiting ? t("providers:accounts.loginWaiting") : t("providers:accounts.loginError", { error: login.error })}
				</div>
				{waiting && login.code ? (
					<div className="an-item__sub">
						{t("providers:accounts.loginCode")}{" "}
						<strong className="an-mono" data-testid="provider-login-code">
							{login.code}
						</strong>
					</div>
				) : null}
				{waiting && login.url ? (
					<a className="an-item__sub oauth-link" href={login.url} target="_blank" rel="noopener noreferrer">
						{t("providers:accounts.loginOpen")}
					</a>
				) : null}
			</div>
			{waiting && login.url && !login.code ? (
				<form className="flex items-center gap-2 an-grow" onSubmit={submit}>
					<input
						className="an-input an-grow"
						aria-label={t("providers:accounts.loginCallback")}
						placeholder="http://localhost:1455/auth/callback?code=...&state=..."
						value={callback}
						onInput={(e) => setCallback(targetValue(e))}
					/>
					<button type="submit" className="an-btn an-btn--sm" disabled={!callback.trim()}>
						{t("onboarding:provider.submitCallback")}
					</button>
				</form>
			) : null}
			<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={() => cancelAccountLogin(provider)}>
				{waiting ? t("common:actions.cancel") : t("providers:accounts.loginDismiss")}
			</button>
		</div>
	);
}

interface AccountRowProps {
	provider: string;
	account: ProviderAccount;
	index: number;
	storedCount: number;
	storedIndex: number;
	onEdit: () => void;
}

function AccountRow({ provider, account, index, storedCount, storedIndex, onEdit }: AccountRowProps): VNode {
	const editable = account.source === "store";
	const name = account.label;
	const limit = account.limit;
	const loggedOut = account.oauth && account.loggedIn === false;
	const details = account.oauth ? [account.login, account.baseUrl] : [account.keyHint, account.baseUrl];
	function onRemove(): void {
		void requestConfirm(t("providers:accounts.removeConfirm", { name })).then((yes) => {
			if (yes) void removeAccount(provider, account.id);
		});
	}
	return (
		<div
			className="an-item providers-account flex-nowrap"
			data-testid="provider-account"
			data-account-id={account.id}
			data-limited={limit ? "true" : "false"}
		>
			<span className="an-badge tabular-nums" aria-hidden="true">
				{index + 1}
			</span>
			<div className="an-grow min-w-0">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="an-item__title truncate">{name}</span>
					{limit ? (
						<span className="an-badge an-badge--warn" data-testid="provider-account-limit" title={limit.message}>
							<span className="an-i an-i-clock an-i--sm" aria-hidden="true" />
							{t(
								`providers:accounts.limit.${limit.reason === "quota" && limit.resetKnown === false ? "quotaUnknown" : limit.reason}`,
								{ time: limitTime(limit.until) },
							)}
						</span>
					) : null}
					{account.oauth ? <span className="an-badge">{t("providers:oauth")}</span> : null}
					{loggedOut ? (
						<span className="an-badge an-badge--warn" data-testid="provider-account-logged-out">
							{t("providers:accounts.notLoggedIn")}
						</span>
					) : null}
					{editable ? null : <span className="an-badge">{t("providers:accounts.fromConfig")}</span>}
				</div>
				<div className="an-item__sub an-mono truncate" data-testid="provider-account-detail">
					{details.filter(Boolean).join(" · ")}
				</div>
			</div>
			{editable ? (
				<div className="flex items-center gap-1">
					<IconButton
						icon="arrow-up"
						label={t("providers:accounts.moveUp", { name })}
						disabled={storedIndex === 0}
						onClick={() => void moveAccount(provider, account.id, -1)}
						testId="provider-account-up"
					/>
					<IconButton
						icon="chevron-down"
						label={t("providers:accounts.moveDown", { name })}
						disabled={storedIndex >= storedCount - 1}
						onClick={() => void moveAccount(provider, account.id, 1)}
						testId="provider-account-down"
					/>
					{account.oauth ? (
						<IconButton
							icon="refresh"
							label={t("providers:accounts.relogin", { name })}
							onClick={() => void startAccountLogin(provider, { account: account.id })}
							testId="provider-account-relogin"
						/>
					) : null}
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
				</div>
			) : null}
		</div>
	);
}

/** `editing` value while the new-login form is open (account ids never start with `:`). */
const LOGIN_FORM = ":login";

interface AccountListProps {
	group: ProviderGroup;
}

export function AccountList({ group }: AccountListProps): VNode {
	const provider = group.provider;
	const [editing, setEditing] = useState<string | null>(null);
	useEffect(() => {
		void fetchAccounts(provider);
	}, [provider]);
	const accounts = providerAccounts.value.get(provider) || [];
	const stored = accounts.filter((a) => a.source === "store");
	const error = accountErrors.value.get(provider);
	const kinds = providerAccountKinds.value.get(provider) || { apiKeys: true, logins: false };
	const login = accountLogins.value.get(provider);
	const empty: AccountDraft = { label: "", apiKey: "", baseUrl: "" };

	return (
		<div className="providers-accounts" data-testid="provider-accounts">
			<div className="an-item">
				<div className="an-grow">
					<div className="an-item__title">{t("providers:accounts.title")}</div>
					<div className="an-item__sub">{t("providers:accounts.hint")}</div>
				</div>
				<div className="flex items-center gap-1 flex-wrap">
					{kinds.logins && editing !== LOGIN_FORM && !login ? (
						<button
							type="button"
							className="an-btn an-btn--sm"
							data-testid="provider-account-login"
							onClick={() => setEditing(LOGIN_FORM)}
						>
							<span className="an-i an-i-user an-i--sm" aria-hidden="true" />
							{t("providers:accounts.login")}
						</button>
					) : null}
					{kinds.apiKeys && editing !== "" ? (
						<button
							type="button"
							className="an-btn an-btn--sm"
							data-testid="provider-account-add"
							onClick={() => setEditing("")}
						>
							<span className="an-i an-i-plus an-i--sm" aria-hidden="true" />
							{t("providers:accounts.add")}
						</button>
					) : null}
				</div>
			</div>
			{editing === LOGIN_FORM ? <LoginForm provider={provider} onDone={() => setEditing(null)} /> : null}
			{login ? <LoginProgress provider={provider} login={login} /> : null}
			{accounts.map((account, index) =>
				editing === account.id ? (
					<AccountForm
						key={account.id}
						provider={provider}
						initial={{ id: account.id, label: account.label, apiKey: "", baseUrl: account.baseUrl || "" }}
						oauth={account.oauth}
						onDone={() => setEditing(null)}
					/>
				) : (
					<AccountRow
						key={account.id}
						provider={provider}
						account={account}
						index={index}
						storedCount={stored.length}
						storedIndex={stored.indexOf(account)}
						onEdit={() => setEditing(account.id)}
					/>
				),
			)}
			{editing === "" ? <AccountForm provider={provider} initial={empty} onDone={() => setEditing(null)} /> : null}
			{error ? (
				<div className="an-item an-item__sub text-state-error" role="alert">
					{error}
				</div>
			) : null}
		</div>
	);
}
