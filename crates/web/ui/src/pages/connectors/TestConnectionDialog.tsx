import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { useTranslation } from "../../i18n";
import type { ConnectorAccount, ConnectorCalendar } from "../../types/connector";
import { connectorRpc } from "./rpc";

interface TestConnectionDialogProps {
	account: ConnectorAccount;
	onClose: () => void;
}

/** Connects once, and shows what the account gives access to. */
export function TestConnectionDialog({ account, onClose }: TestConnectionDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [calendars, setCalendars] = useState<ConnectorCalendar[] | null>(null);
	const [channelReady, setChannelReady] = useState(false);
	const [emailReady, setEmailReady] = useState(false);
	const [emailAddress, setEmailAddress] = useState<string | undefined>();
	const [mailboxes, setMailboxes] = useState<Array<{ id: string; displayName?: string }>>([]);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		connectorRpc("connectors.accounts.test", { id: account.id })
			.then((payload) => {
				if (!active) return;
				if ("calendars" in payload) setCalendars(payload.calendars);
				else if ("channelReady" in payload) setChannelReady(payload.channelReady);
				else {
					setEmailReady(payload.emailReady);
					setEmailAddress(payload.emailAddress);
					setMailboxes(payload.mailboxes ?? []);
				}
			})
			.catch((caught: unknown) => {
				if (active) setError(caught instanceof Error ? caught.message : String(caught));
			});
		return () => {
			active = false;
		};
	}, [account.id]);

	const title =
		account.kind === "caldav"
			? t("connections.testTitle")
			: account.kind === "channel_history"
				? t("connections.testChannelTitle")
				: t("connections.testEmailTitle");

	return (
		<Dialog
			open
			onClose={onClose}
			title={title}
			subtitle={account.name}
			footer={<Button onClick={onClose}>{t("close")}</Button>}
		>
			<div aria-live="polite" className="empty:hidden">
				{calendars || channelReady || emailReady || error ? null : <Loading label={t("connections.testing")} />}
				{channelReady ? <Notice tone="ok">{t("connections.channelReady")}</Notice> : null}
				{emailReady ? (
					<Notice tone="ok">
						{emailAddress ? t("connections.emailReadyAddress", { email: emailAddress }) : t("connections.emailReady")}
					</Notice>
				) : null}
			</div>
			{error ? <Notice tone="error">{error}</Notice> : null}
			{mailboxes.length > 0 ? (
				<List label={t("datasets.mailboxes")}>
					{mailboxes.map((mailbox) => (
						<ListRow key={mailbox.id} title={mailbox.displayName || mailbox.id} />
					))}
				</List>
			) : null}
			{calendars?.length === 0 ? <EmptyState compact title={t("connections.noCalendars")} /> : null}
			{calendars && calendars.length > 0 ? (
				<List label={title}>
					{calendars.map((calendar) => (
						<ListRow
							key={calendar.href}
							title={<span>{calendar.displayName || calendar.href}</span>}
							badges={calendar.supportsSync ? <Badge size="sm">{t("connections.supportsSync")}</Badge> : null}
							meta={calendar.description}
						/>
					))}
				</List>
			) : null}
		</Dialog>
	);
}
