// ── The session's provider account, in the composer ─────────

import { findAccount } from "../../account-choices";
import { AccountSelect } from "../../components/AccountSelect";
import { IconButton } from "../../components/ui/IconButton";
import { Notice } from "../../components/ui/Notice";
import { useTranslation } from "../../i18n";
import { setSessionAccount } from "../../models";
import { choicesFor, providerOfModel } from "../../stores/account-store";
import { modelStore } from "../../stores/model-store";
import { type Session, sessionStore } from "../../stores/session-store";
import { keepFocusAfter } from "./keep-focus-after";

/** The account the session uses; empty is Automatic, also when the chosen one was deleted. */
export function sessionAccount(session: Session | null | undefined): string {
	if (!session || session.accountRemovedLabel) return "";
	return session.accountId ?? "";
}

interface SessionAccountSelectProps {
	look: "chip" | "list";
}

export function SessionAccountSelect({ look }: SessionAccountSelectProps) {
	const { t } = useTranslation("chat");
	const session = sessionStore.activeSession.value;
	// Session fields are plain: this is what re-renders when one changes.
	void session?.dataVersion.value;
	const model = modelStore.selectedModel.value;
	if (!model || session?.external_agent_kind) return null;
	return (
		<AccountSelect
			look={look}
			model={model.id}
			value={sessionAccount(session)}
			label={t("account.label")}
			disabled={sessionStore.refreshInProgressKey.value === sessionStore.activeSessionKey.value}
			onChange={(account) => setSessionAccount(sessionStore.activeSessionKey.value, account)}
		/>
	);
}

/** Says the session fell back to Automatic because its account was deleted. */
export function RemovedAccountNotice() {
	const { t } = useTranslation("chat");
	const session = sessionStore.activeSession.value;
	void session?.dataVersion.value;
	const name = session?.accountRemovedLabel;
	// Nothing to pick from when the provider is down to one account.
	const canChoose = Boolean(choicesFor(providerOfModel(modelStore.selectedModel.value?.id)));
	return (
		<div className="composer-notice" aria-live="polite">
			{session && name ? (
				<Notice
					compact
					tone="warn"
					data-testid="account-removed"
					actions={
						<>
							{canChoose ? <SessionAccountSelect look="chip" /> : null}
							<IconButton
								icon="x"
								label={t("account.keepAutomatic")}
								onClick={() => void keepFocusAfter(() => setSessionAccount(session.key, ""))}
							/>
						</>
					}
				>
					{t("account.removed", { name })}
				</Notice>
			) : null}
		</div>
	);
}

/** The chosen account's name for the phone chip; empty on Automatic. */
export function sessionAccountName(): string {
	const session = sessionStore.activeSession.value;
	void session?.dataVersion.value;
	const choices = choicesFor(providerOfModel(modelStore.selectedModel.value?.id));
	return findAccount(choices, sessionAccount(session))?.label ?? "";
}
