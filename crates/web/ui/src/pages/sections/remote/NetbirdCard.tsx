import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Card } from "../../../components/ui/Card";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { MissingCli, ModeField, RemoteError, StatusError } from "./RemoteParts";
import type { Mesh, NetbirdStatus } from "./remote-status";

interface NetbirdCardProps {
	netbird: Mesh<NetbirdStatus>;
}

function facts(status: NetbirdStatus): KeyValueItem[] {
	const items: KeyValueItem[] = [];
	if (status.peer_ip) items.push({ label: t("settings:remote.peerIp"), value: status.peer_ip, mono: true });
	if (status.dns_name) items.push({ label: t("settings:remote.dns"), value: status.dns_name, mono: true });
	if (status.url) {
		items.push({
			label: t("settings:remote.url"),
			value: <ExternalLink href={status.url}>{status.url}</ExternalLink>,
			mono: true,
			copy: status.url,
		});
	}
	return items;
}

export function NetbirdCard({ netbird }: NetbirdCardProps): VNode {
	const { status, failure, loading, mode, configuring, error } = netbird;
	const items = status ? facts(status) : [];
	return (
		<Card title="NetBird" meta={t("settings:remote.netbirdIntro")}>
			{loading && !(status || failure) ? <Loading /> : null}
			{error ? <RemoteError error={error} /> : <StatusError service="NetBird" reader={netbird} />}
			{status?.installed === false ? (
				<MissingCli
					cli="netbird"
					installHref="https://docs.netbird.io/how-to/installation"
					installLabel={t("onboarding:remote.installNetbird")}
					checking={loading}
					onRecheck={() => void netbird.refresh()}
				/>
			) : null}
			{status === null || status.installed === false ? null : (
				<>
					{status.netbird_up === false ? (
						<Notice tone="warn">
							<RichText text={t("settings:remote.netbirdDown")} />
						</Notice>
					) : null}
					<ModeField
						modes={[
							{ mode: "off", meta: t("settings:remote.netbirdOffHint") },
							{ mode: "serve", meta: t("settings:remote.netbirdServeHint") },
						]}
						value={mode}
						configuring={configuring}
						onChange={(next) => void netbird.setMode(next)}
					/>
					{items.length > 0 ? <KeyValue items={items} /> : null}
				</>
			)}
		</Card>
	);
}
