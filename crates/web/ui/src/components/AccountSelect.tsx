// ── Which account of a provider answers ─────────────────────
//
// Shown wherever a model is chosen, and only when that model's provider has
// several accounts. "Automatic" is the empty value.

import type { ComponentChildren, VNode } from "preact";
import { type AccountValueKind, accountLabel, currentStatus, findAccount } from "../account-choices";
import { accountStatusText, automaticHint } from "../account-format";
import { useTranslation } from "../i18n";
import { choicesFor, fetchAccountChoices, keepAccount, providerOfModel } from "../stores/account-store";
import type { AccountChoice, ProviderAccountChoices } from "../types/account";
import { SelectField } from "./forms";
import { ModelSelect } from "./ModelSelect";
import { MenuButton, type MenuSpec } from "./ui/Menu";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

interface AccountSelectProps {
	/** The chosen model; its provider's accounts are listed. */
	model: string;
	/** The chosen account's id or slug; empty is Automatic. */
	value: string;
	onChange: (account: string) => void;
	/**
	 * `field` is a labelled form field, `chip` a compact button with a menu,
	 * `list` one row per account for the phone sheet.
	 */
	look?: "field" | "chip" | "list";
	/** What `onChange` gives: ids by default, slugs for settings kept in files. */
	valueKind?: AccountValueKind;
	id?: string;
	label?: string;
	disabled?: boolean;
}

interface AccountOption {
	value: string;
	name: string;
	/** Status or limit; empty for a ready account. */
	detail: string;
	limited: boolean;
}

function accountOption(account: AccountChoice, valueKind: AccountValueKind): AccountOption {
	const ready = currentStatus(account) === "ready";
	return {
		value: account[valueKind],
		name: accountLabel(account),
		detail: ready ? "" : accountStatusText(account),
		limited: !ready,
	};
}

function accountOptions(choices: ProviderAccountChoices, valueKind: AccountValueKind, t: Translate): AccountOption[] {
	return [
		{ value: "", name: t("accounts.automatic"), detail: automaticHint(choices.automatic), limited: false },
		...choices.accounts.map((account) => accountOption(account, valueKind)),
	];
}

function accountMenu(
	options: AccountOption[],
	selected: string,
	label: string,
	onChange: (value: string) => void,
): MenuSpec {
	return {
		label,
		items: options.map((option) => ({
			id: option.value || "automatic",
			label: option.name,
			description: option.detail || undefined,
			checked: option.value === selected,
			onSelect: () => onChange(option.value),
		})),
	};
}

export function AccountSelect({
	model,
	value,
	onChange,
	look = "field",
	valueKind = "id",
	id = "accountSelect",
	label,
	disabled = false,
}: AccountSelectProps): VNode | null {
	const { t } = useTranslation("providers");
	const choices = choicesFor(providerOfModel(model));
	if (!choices) return null;
	const title = label ?? t("accounts.choice");
	const options = accountOptions(choices, valueKind, t);
	const found = findAccount(choices, value);
	const selected = found ? found[valueKind] : "";
	const current = options.find((option) => option.value === selected) ?? options[0];

	if (look === "chip") {
		return (
			<MenuButton
				bare
				label={`${title}: ${current.name}`}
				className="model-combo-btn account-chip"
				disabled={disabled}
				getMenu={() => {
					void fetchAccountChoices();
					return accountMenu(options, selected, title, onChange);
				}}
			>
				<span className={`icon icon-sm ${current.limited ? "icon-clock" : "icon-person"}`} aria-hidden="true" />
				<span className="truncate">{current.name}</span>
				<span className="icon icon-sm icon-chevron-down model-combo-chevron" aria-hidden="true" />
			</MenuButton>
		);
	}

	if (look === "list") {
		return (
			<fieldset className="composer-sheet-models m-0 min-w-0 border-0 p-0" aria-label={title}>
				{options.map((option) => (
					<button
						key={option.value || "automatic"}
						type="button"
						className="composer-sheet-model"
						aria-pressed={option.value === selected}
						disabled={disabled}
						onClick={() => onChange(option.value)}
					>
						<span className="min-w-0 py-1">
							<span className="block truncate">{option.name}</span>
							{option.detail ? <span className="block text-xs text-ink-muted">{option.detail}</span> : null}
						</span>
					</button>
				))}
			</fieldset>
		);
	}

	// A saved account that is gone stays visible until another choice is saved.
	const missing = value && !found ? [{ value, label: t("accounts.deletedOption") }] : [];
	return (
		<SelectField
			id={id}
			className=""
			label={title}
			value={found ? selected : value}
			onChange={onChange}
			options={[
				...options.map((option) => ({
					value: option.value,
					label: option.value && option.detail ? `${option.name} — ${option.detail}` : option.name,
				})),
				...missing,
			]}
			help={missing.length > 0 ? t("accounts.deletedHelp") : undefined}
			disabled={disabled}
		/>
	);
}

interface DeletedAccountNoticeProps {
	/** The deleted account's name; nothing shows without one. */
	name: string | null | undefined;
}

/** Shown even when there is no other account to choose, unlike the choice itself. */
export function DeletedAccountNotice({ name }: DeletedAccountNoticeProps): VNode | null {
	const { t } = useTranslation("providers");
	if (!name) return null;
	return (
		<div className="alert-warning-text" role="status" data-testid="deleted-account">
			{t("accounts.deletedNamed", { name })}
		</div>
	);
}

interface ModelAccountSelectProps {
	/** Names the model field. */
	label: string;
	hint?: ComponentChildren;
	models: Parameters<typeof ModelSelect>[0]["models"];
	model: string;
	account: string;
	/** Name of the account the saved choice lost, said until another is chosen. */
	deletedAccount?: string | null;
	/** Gives both: another provider's model puts the account back on Automatic. */
	onChange: (model: string, account: string) => void;
	accountFieldId: string;
	valueKind?: AccountValueKind;
}

/** A model picker followed by the account that answers. */
export function ModelAccountSelect({
	label,
	hint,
	models,
	model,
	account,
	deletedAccount,
	onChange,
	accountFieldId,
	valueKind,
}: ModelAccountSelectProps): VNode {
	return (
		<>
			<ModelSelect
				label={label}
				hint={hint}
				models={models}
				value={model}
				onChange={(next) => onChange(next, keepAccount(model, next, account))}
			/>
			<AccountSelect
				id={accountFieldId}
				model={model}
				value={account}
				onChange={(next) => onChange(model, next)}
				valueKind={valueKind}
			/>
			{account ? null : <DeletedAccountNotice name={deletedAccount} />}
		</>
	);
}
