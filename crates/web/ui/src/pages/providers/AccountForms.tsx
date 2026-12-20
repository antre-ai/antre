// What adds, changes or signs in an account, inside the row of its provider.

import type { RefObject, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { raisesScreenKeyboard } from "../../components/ui/viewport";
import { t } from "../../i18n";
import { LoginCode } from "../../providers/LoginCode";
import {
	type AccountDraft,
	type AccountLogin,
	cancelAccountLogin,
	completeAccountLogin,
	providerAccounts,
	saveAccount,
	startAccountLogin,
} from "./accounts";

/**
 * For a form that opens in a row of a list: brings the whole row into view, as it may be far from the
 * button that opened it, and puts the cursor in its first field. Where that would raise the
 * keyboard of the screen, the form itself takes the focus (`tabIndex={-1}` and a name). With `data-opened` on the form, the page
 * gives the focus back to the button.
 */
function useFormFocus(): RefObject<HTMLFormElement | null> {
	const form = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		(raisesScreenKeyboard() ? form.current : form.current?.querySelector("input"))?.focus({ preventScroll: true });
		form.current?.closest("li")?.scrollIntoView({ block: "nearest" });
	}, []);
	return form;
}

interface NameFieldProps {
	provider: string;
	/** The account that is edited: its own name is not a double. */
	accountId?: string;
	value: string;
	onInput: (value: string) => void;
}

function isNameTaken(provider: string, name: string, accountId: string | undefined): boolean {
	const wanted = name.trim().toLowerCase();
	const accounts = providerAccounts.value.get(provider)?.accounts ?? [];
	return wanted !== "" && accounts.some(({ id, label }) => id !== accountId && label.trim().toLowerCase() === wanted);
}

/** The server takes two accounts with one name, and tells them apart by their id. */
function NameField({ provider, accountId, value, onInput }: NameFieldProps): VNode {
	return (
		<div className="flex flex-col gap-2">
			<TextField
				label={t("providers:accounts.label")}
				placeholder={t("providers:accounts.labelPlaceholder")}
				value={value}
				onInput={onInput}
			/>
			<div aria-live="polite">
				{isNameTaken(provider, value, accountId) ? (
					<Notice tone="warn" live="off">
						{t("providers:accounts.nameTaken", { name: value.trim() })}
					</Notice>
				) : null}
			</div>
		</div>
	);
}

interface AccountFormProps {
	provider: string;
	initial: AccountDraft;
	onDone: () => void;
}

export function AccountForm({ provider, initial, onDone }: AccountFormProps): VNode {
	const [draft, setDraft] = useState<AccountDraft>(initial);
	const [busy, setBusy] = useState(false);
	const errors = useFormErrors();
	const form = useFormFocus();
	const isNew = !initial.id;

	async function submit(event: Event): Promise<void> {
		event.preventDefault();
		if (busy) return;
		if (!errors.accept({ key: isNew && !draft.apiKey.trim() ? t("providers:accounts.apiKeyRequired") : null })) return;
		setBusy(true);
		const refused = await saveAccount(provider, draft);
		setBusy(false);
		if (refused) errors.refuse(refused);
		else onDone();
	}

	return (
		<form
			ref={form}
			data-opened
			tabIndex={-1}
			aria-label={isNew ? t("providers:accounts.add") : t("providers:accounts.edit", { name: initial.label })}
			className="flex flex-col gap-4 py-1"
			data-testid="provider-account-form"
			noValidate
			onSubmit={(event) => void submit(event)}
		>
			<NameField
				provider={provider}
				accountId={initial.id}
				value={draft.label}
				onInput={(label) => setDraft({ ...draft, label })}
			/>
			{initial.oauth ? null : (
				<>
					<TextField
						{...errors.field("key")}
						type="password"
						mono
						required={isNew}
						label={t("providers:accounts.apiKey")}
						hint={isNew ? undefined : t("providers:accounts.apiKeyKeep")}
						placeholder="sk-..."
						value={draft.apiKey}
						onInput={(apiKey) => setDraft({ ...draft, apiKey })}
					/>
					<TextField
						mono
						label={t("providers:endpointOptional")}
						hint={t("providers:endpointHint")}
						placeholder="https://api.example.com/v1"
						value={draft.baseUrl}
						onInput={(baseUrl) => setDraft({ ...draft, baseUrl })}
					/>
				</>
			)}
			<Checkbox
				label={t("providers:accounts.standby")}
				hint={t("providers:accounts.standbyHint")}
				checked={draft.standby}
				onChange={(standby) => setDraft({ ...draft, standby })}
			/>
			<Actions>
				<Button onClick={onDone}>{t("common:actions.cancel")}</Button>
				<Button type="submit" variant="primary" busy={busy}>
					{t("providers:accounts.save")}
				</Button>
				<FormMessage error={errors.refusal} />
			</Actions>
		</form>
	);
}

interface LoginFormProps {
	provider: string;
	/** Names the form: the first login of a provider, or another one. */
	title: string;
	onDone: () => void;
}

/** Name a new account, then start its OAuth login. */
export function LoginForm({ provider, title, onDone }: LoginFormProps): VNode {
	const [label, setLabel] = useState("");
	const form = useFormFocus();
	function submit(event: Event): void {
		event.preventDefault();
		void startAccountLogin(provider, { newAccount: true, label: label.trim() });
		onDone();
	}
	return (
		<form
			ref={form}
			data-opened
			tabIndex={-1}
			aria-label={title}
			className="flex flex-col gap-4 py-1"
			data-testid="provider-login-form"
			onSubmit={submit}
		>
			<NameField provider={provider} value={label} onInput={setLabel} />
			<Actions>
				<Button onClick={onDone}>{t("common:actions.cancel")}</Button>
				<Button type="submit" variant="primary">
					{t("providers:accounts.loginStart")}
				</Button>
			</Actions>
		</form>
	);
}

function CallbackForm({ provider }: { provider: string }): VNode {
	const [callback, setCallback] = useState("");
	const [busy, setBusy] = useState(false);
	const errors = useFormErrors();
	async function submit(event: Event): Promise<void> {
		event.preventDefault();
		if (busy) return;
		if (!errors.accept({ callback: callback.trim() ? null : t("providers:accounts.loginCallbackRequired") })) return;
		setBusy(true);
		errors.accept({ callback: await completeAccountLogin(provider, callback.trim()) });
		setBusy(false);
	}
	return (
		<form className="flex flex-col items-start gap-2" onSubmit={(event) => void submit(event)}>
			<TextField
				className="w-full"
				mono
				label={t("providers:accounts.loginCallback")}
				hint={t("providers:accounts.loginCallbackHint")}
				{...errors.field("callback")}
				placeholder="http://localhost:1455/auth/callback?code=...&state=..."
				value={callback}
				onInput={setCallback}
			/>
			<Button type="submit" size="sm" busy={busy}>
				{t("providers:accounts.loginCallbackSubmit")}
			</Button>
		</form>
	);
}

interface LoginProgressProps {
	provider: string;
	login: AccountLogin;
}

/** Where a login stands: the page or code to use, a callback to paste, or why it failed. */
export function LoginProgress({ provider, login }: LoginProgressProps): VNode {
	if (login.error) {
		return (
			<Notice
				key="failed"
				tone="error"
				title={t("providers:accounts.loginError", { error: login.error })}
				actions={
					<Button size="sm" onClick={() => cancelAccountLogin(provider)}>
						{t("providers:accounts.loginDismiss")}
					</Button>
				}
				data-testid="provider-login-progress"
			/>
		);
	}
	return (
		<Notice
			key="waiting"
			title={t("providers:accounts.loginWaiting")}
			actions={
				<Button size="sm" onClick={() => cancelAccountLogin(provider)}>
					{t("common:actions.cancel")}
				</Button>
			}
			data-testid="provider-login-progress"
		>
			<div className="flex flex-col gap-3">
				{login.code ? (
					<div className="flex flex-col gap-1">
						<p>{t("providers:accounts.loginCode")}</p>
						<LoginCode code={login.code} />
					</div>
				) : null}
				{login.url ? (
					<p>
						<ExternalLink href={login.url}>{t("providers:accounts.loginOpen")}</ExternalLink>
					</p>
				) : null}
				{login.url && !login.code ? <CallbackForm provider={provider} /> : null}
			</div>
		</Notice>
	);
}
