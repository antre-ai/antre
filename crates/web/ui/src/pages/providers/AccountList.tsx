// ── LLMs page: a provider's accounts ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { automaticHint } from "../../account-format";
import { t } from "../../i18n";
import { targetChecked, targetValue } from "../../typed-events";
import type { AutomaticMode } from "../../types/account";
import { AccountRow } from "./AccountRow";
import {
	type AccountDraft,
	type AccountLogin,
	type AccountsInfo,
	accountErrors,
	accountLogins,
	cancelAccountLogin,
	completeAccountLogin,
	fetchAccounts,
	providerAccounts,
	saveAccount,
	setAutomatic,
	startAccountLogin,
} from "./accounts";
import type { ProviderGroup } from "./state";

interface AccountFormProps {
	provider: string;
	initial: AccountDraft;
	onDone: () => void;
}

function AccountForm({ provider, initial, onDone }: AccountFormProps): VNode {
	const [draft, setDraft] = useState<AccountDraft>(initial);
	const [busy, setBusy] = useState(false);
	const isNew = !initial.id;
	const oauth = Boolean(initial.oauth);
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
			<label className="flex items-center gap-2 w-full text-xs text-ink-muted">
				<input
					type="checkbox"
					checked={draft.standby}
					onChange={(e) => setDraft({ ...draft, standby: targetChecked(e) })}
				/>
				{t("providers:accounts.standbyOption")}
			</label>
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

interface AutomaticModeRowProps {
	info: AccountsInfo;
}

const AUTOMATIC_MODES: AutomaticMode[] = ["rotate", "first"];

/** What Automatic does when this provider has several accounts. */
function AutomaticModeRow({ info }: AutomaticModeRowProps): VNode {
	return (
		<div className="an-item" data-testid="provider-automatic">
			<div className="grow basis-48 min-w-0">
				<div className="an-item__title">{t("providers:accounts.automatic")}</div>
				<div className="an-item__sub">
					{automaticHint(info.automatic)}
					{info.automaticReadOnly ? ` ${t("providers:accounts.automaticReadOnly")}` : ""}
				</div>
			</div>
			<fieldset className="an-segment m-0" aria-label={t("providers:accounts.automatic")}>
				{AUTOMATIC_MODES.map((mode) => (
					<button
						key={mode}
						type="button"
						className={`${info.automatic === mode ? "is-active" : ""} disabled:cursor-not-allowed`}
						aria-pressed={info.automatic === mode}
						disabled={info.automaticReadOnly}
						onClick={() => void setAutomatic(info.provider, mode)}
					>
						{t(`providers:accounts.automaticMode.${mode}`)}
					</button>
				))}
			</fieldset>
		</div>
	);
}

/** `editing` value while the new-login form is open (account ids never start with `:`). */
const LOGIN_FORM = ":login";

const EMPTY_DRAFT: AccountDraft = { label: "", apiKey: "", baseUrl: "", standby: false };

interface AccountListProps {
	group: ProviderGroup;
}

export function AccountList({ group }: AccountListProps): VNode {
	const provider = group.provider;
	const [editing, setEditing] = useState<string | null>(null);
	useEffect(() => {
		void fetchAccounts(provider);
	}, [provider]);
	const info = providerAccounts.value.get(provider);
	const accounts = info?.accounts ?? [];
	const error = accountErrors.value.get(provider);
	const login = accountLogins.value.get(provider);

	return (
		<div className="providers-accounts" data-testid="provider-accounts">
			<div className="an-item">
				<div className="an-grow">
					<div className="an-item__title">{t("providers:accounts.title")}</div>
					{accounts.length > 0 ? null : <div className="an-item__sub">{t("providers:accounts.none")}</div>}
				</div>
				<div className="flex items-center gap-1 flex-wrap">
					{info?.logins && editing !== LOGIN_FORM && !login ? (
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
					{info?.apiKeys && editing !== "" ? (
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
			{accounts.map((account) =>
				editing === account.id ? (
					<AccountForm
						key={account.id}
						provider={provider}
						initial={{
							id: account.id,
							label: account.label,
							apiKey: "",
							baseUrl: account.endpoint || "",
							standby: account.standby,
							oauth: account.credential === "oauth",
						}}
						onDone={() => setEditing(null)}
					/>
				) : (
					<AccountRow
						key={account.id}
						provider={provider}
						account={account}
						accounts={accounts}
						onEdit={() => setEditing(account.id)}
					/>
				),
			)}
			{editing === "" ? (
				<AccountForm provider={provider} initial={EMPTY_DRAFT} onDone={() => setEditing(null)} />
			) : null}
			{info && accounts.length > 1 ? <AutomaticModeRow info={info} /> : null}
			{error ? (
				<div className="an-item an-item__sub text-state-error" role="alert">
					{error}
				</div>
			) : null}
		</div>
	);
}
