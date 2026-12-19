import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { automaticHint } from "../../account-format";
import { Button } from "../../components/ui/Button";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Segmented } from "../../components/ui/Segmented";
import { EmptyState, Loading } from "../../components/ui/States";
import { t } from "../../i18n";
import type { AutomaticMode } from "../../types/account";
import { AccountForm, LoginForm, LoginProgress } from "./AccountForms";
import { AccountRow } from "./AccountRow";
import {
	type AccountDraft,
	type AccountsInfo,
	AUTOMATIC_ROW,
	accountLoadErrors,
	accountLogins,
	accountRefusals,
	fetchAccounts,
	providerAccounts,
	setAutomatic,
} from "./accounts";
import { DetailSection } from "./DetailSection";
import { focusAfterRemoval } from "./focus";
import type { ProviderGroup } from "./state";

const AUTOMATIC_MODES: AutomaticMode[] = ["rotate", "first"];

/** What Automatic does when this provider has several accounts. */
function AutomaticModeRow({ info }: { info: AccountsInfo }): VNode {
	const refusal = accountRefusals.value.get(info.provider);
	return (
		<ListRow
			data-testid="provider-automatic"
			title={t("providers:accounts.automatic")}
			meta={[automaticHint(info.automatic), info.automaticReadOnly ? t("providers:accounts.automaticReadOnly") : ""]
				.filter(Boolean)
				.join(" ")}
			error={refusal?.row === AUTOMATIC_ROW ? <span role="alert">{refusal.message}</span> : null}
			actions={
				<Segmented
					size="sm"
					label={t("providers:accounts.automatic")}
					activation="manual"
					value={info.automatic}
					disabled={info.automaticReadOnly}
					onChange={(mode) => void setAutomatic(info.provider, mode)}
					options={AUTOMATIC_MODES.map((mode) => ({
						value: mode,
						label: t(`providers:accounts.automaticMode.${mode}`),
					}))}
				/>
			}
		/>
	);
}

/** `editing` while the form of a new login or of a new key is open (account ids never start with `:`). */
const LOGIN_FORM = ":login";
const KEY_FORM = ":key";

const EMPTY_DRAFT: AccountDraft = { label: "", apiKey: "", baseUrl: "", standby: false };

function loginText(info: AccountsInfo | undefined): string {
	return t(info?.accounts.length ? "providers:accounts.login" : "providers:accounts.loginStart");
}

interface EditingProps {
	group: ProviderGroup;
	info: AccountsInfo | undefined;
	editing: string | null;
	onEdit: (editing: string | null) => void;
}

function AddAccountButtons({ group, info, editing, onEdit }: EditingProps): VNode {
	const signingIn = editing === LOGIN_FORM || accountLogins.value.has(group.provider);
	return (
		<>
			{info?.logins && !signingIn ? (
				<Button size="sm" icon="user" data-testid="provider-account-login" onClick={() => onEdit(LOGIN_FORM)}>
					{loginText(info)}
				</Button>
			) : null}
			{info?.apiKeys && editing !== KEY_FORM ? (
				<Button size="sm" icon="plus" data-testid="provider-account-add" onClick={() => onEdit(KEY_FORM)}>
					{t("providers:accounts.add")}
				</Button>
			) : null}
		</>
	);
}

/** The accounts in the order they are tried, with the forms that add one. */
function AccountRows({ group, info, editing, onEdit }: EditingProps): VNode {
	const provider = group.provider;
	const box = useRef<HTMLDivElement>(null);
	const accounts = info?.accounts ?? [];
	const close = (): void => onEdit(null);
	return (
		<div ref={box} tabIndex={-1}>
			{accounts.length > 0 || editing ? (
				<List label={t("providers:accounts.title")}>
					{editing === LOGIN_FORM ? (
						<ListRow title={loginText(info)}>
							<LoginForm provider={provider} title={loginText(info)} onDone={close} />
						</ListRow>
					) : null}
					{accounts.map((account) => (
						<AccountRow
							key={account.id}
							provider={provider}
							account={account}
							accounts={accounts}
							editing={editing === account.id}
							onEdit={(open) => onEdit(open ? account.id : null)}
							onRemoved={() => focusAfterRemoval(box.current)}
						/>
					))}
					{editing === KEY_FORM ? (
						<ListRow title={t("providers:accounts.add")}>
							<AccountForm provider={provider} initial={EMPTY_DRAFT} onDone={close} />
						</ListRow>
					) : null}
					{info && accounts.length > 1 ? <AutomaticModeRow info={info} /> : null}
				</List>
			) : (
				<EmptyState compact title={t("providers:accounts.none")} />
			)}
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
	const info = providerAccounts.value.get(provider);
	const loadError = accountLoadErrors.value.get(provider);
	const login = accountLogins.value.get(provider);
	const form: EditingProps = { group, info, editing, onEdit: setEditing };

	return (
		<DetailSection
			title={t("providers:accounts.title")}
			data-testid="provider-accounts"
			actions={<AddAccountButtons {...form} />}
		>
			<div aria-live="polite" className="empty:hidden">
				{login ? <LoginProgress provider={provider} login={login} /> : null}
			</div>
			{loadError ? (
				<Notice
					tone="error"
					title={t("providers:accounts.loadFailed")}
					actions={
						<Button size="sm" icon="refresh" onClick={() => void fetchAccounts(provider)}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{loadError}
				</Notice>
			) : null}
			{info ? <AccountRows {...form} info={info} /> : loadError ? null : <Loading />}
		</DetailSection>
	);
}
