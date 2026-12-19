import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Card } from "../../../components/ui/Card";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { MissingCli, ModeField, RemoteError } from "./RemoteParts";
import type { Mesh, NetbirdStatus } from "./remote-status";

interface NetbirdCardProps {
	netbird: Mesh<NetbirdStatus>;
	authReady: boolean;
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

export function NetbirdCard({ netbird, authReady }: NetbirdCardProps): VNode {
	const { status, loading, mode, configuring, error } = netbird;
	const items = status ? facts(status) : [];
	return (
		<Card title="NetBird" meta={t("settings:remote.netbirdIntro")}>
			{loading && !status ? <Loading /> : null}
			<RemoteError error={error} />
			{status?.installed === false ? (
				<MissingCli
					cli="netbird"
					installHref="https://docs.netbird.io/how-to/installation"
					installLabel={t("onboarding:remote.installNetbird")}
					checking={loading}
					onRecheck={() => void netbird.refresh()}
				/>
			) : null}
			{(loading && !status) || status?.installed === false ? null : (
				<>
					{status?.netbird_up === false ? (
						<Notice tone="warn">
							<RichText text={t("settings:remote.netbirdDown")} />
						</Notice>
					) : null}
					<ModeField
						modes={["off", "serve"]}
						value={mode}
						busy={Boolean(configuring)}
						onChange={(next) => void netbird.setMode(next)}
					/>
					{items.length > 0 ? <KeyValue items={items} /> : null}
					{mode === "serve" && !authReady ? (
						<Notice tone="warn">{t("settings:remote.netbirdAuthWarning")}</Notice>
					) : null}
				</>
			)}
		</Card>
	);
}
