// ── LLMs page: a provider's accounts ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { IconButton } from "../../components/IconButton";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { requestConfirm } from "../../ui";
import {
	type AccountDraft,
	accountErrors,
	fetchAccounts,
	moveAccount,
	type ProviderAccount,
	providerAccounts,
	removeAccount,
	saveAccount,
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
	onDone: () => void;
}

function AccountForm({ provider, initial, onDone }: AccountFormProps): VNode {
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
			<input
				className="an-input an-grow"
				type="password"
				autoComplete="off"
				aria-label={t("providers:accounts.apiKey")}
				placeholder={isNew ? t("providers:accounts.apiKey") : t("providers:accounts.apiKeyKeep")}
				value={draft.apiKey}
				onInput={(e) => setDraft({ ...draft, apiKey: targetValue(e) })}
			/>
			<input
				className="an-input an-grow"
				aria-label={t("providers:accounts.baseUrl")}
				placeholder={t("providers:accounts.baseUrlPlaceholder")}
				value={draft.baseUrl}
				onInput={(e) => setDraft({ ...draft, baseUrl: targetValue(e) })}
			/>
			<button type="submit" className="an-btn an-btn--primary an-btn--sm" disabled={!canSave}>
				{t("providers:accounts.save")}
			</button>
			<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={onDone}>
				{t("common:actions.cancel")}
			</button>
		</form>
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
							{t(`providers:accounts.limit.${limit.reason}`, { time: limitTime(limit.until) })}
						</span>
					) : null}
					{editable ? null : <span className="an-badge">{t("providers:accounts.fromConfig")}</span>}
				</div>
				<div className="an-item__sub an-mono truncate">
					{[account.keyHint, account.baseUrl].filter(Boolean).join(" · ")}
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
	const empty: AccountDraft = { label: "", apiKey: "", baseUrl: "" };

	return (
		<div className="providers-accounts" data-testid="provider-accounts">
			<div className="an-item">
				<div className="an-grow">
					<div className="an-item__title">{t("providers:accounts.title")}</div>
					<div className="an-item__sub">{t("providers:accounts.hint")}</div>
				</div>
				{editing === "" ? null : (
					<button
						type="button"
						className="an-btn an-btn--sm"
						data-testid="provider-account-add"
						onClick={() => setEditing("")}
					>
						<span className="an-i an-i-plus an-i--sm" aria-hidden="true" />
						{t("providers:accounts.add")}
					</button>
				)}
			</div>
			{accounts.map((account, index) =>
				editing === account.id ? (
					<AccountForm
						key={account.id}
						provider={provider}
						initial={{ id: account.id, label: account.label, apiKey: "", baseUrl: account.baseUrl || "" }}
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
