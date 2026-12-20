// What a connection reads, in one line.

import { channelLabel } from "../../channel-utils";
import type { SelectOption } from "../../components/ui/Select";
import { t } from "../../i18n";
import type { ConnectorAccount, ConnectorChannelSource, HimalayaBackend } from "../../types/connector";

export const HIMALAYA_BACKENDS: Array<SelectOption<HimalayaBackend>> = [
	{ value: "imap", label: "IMAP" },
	{ value: "jmap", label: "JMAP" },
	{ value: "gmail", label: "Gmail API" },
	{ value: "msgraph", label: "Microsoft Graph" },
	{ value: "maildir", label: "Maildir" },
	{ value: "m2dir", label: "M2dir" },
];

/** "Slack · T0123456789" */
export function channelSummary(channelType: string, accountId: string): string {
	return `${channelLabel(channelType)} · ${accountId}`;
}

export function accountSummary(account: ConnectorAccount, sources: ConnectorChannelSource[]): string {
	switch (account.kind) {
		case "caldav":
			return account.username;
		case "channel_history": {
			const source = sources.find(
				({ channelType, accountId }) => channelType === account.channelType && accountId === account.channelAccountId,
			);
			const summary = channelSummary(account.channelType, account.channelAccountId);
			return source && source.displayName !== source.accountId ? `${source.displayName} · ${summary}` : summary;
		}
		case "gmail":
			return t("connectors:connections.googleWorkspaceCredentials");
		case "himalaya": {
			const backend = HIMALAYA_BACKENDS.find(({ value }) => value === account.himalayaBackend);
			const name = t("connectors:connections.accountNamed", { name: account.himalayaAccountName });
			return `${name} · ${backend?.label ?? account.himalayaBackend}`;
		}
	}
}
