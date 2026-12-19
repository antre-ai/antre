import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { navigate } from "../../../router";
import { settingsPath } from "../../../routes";
import { MissingCli, ModeField, modeLabel, RemoteError } from "./RemoteParts";
import type { Mesh, TailscaleStatus } from "./remote-status";

interface TailscaleCardProps {
	tailscale: Mesh<TailscaleStatus>;
	authReady: boolean;
}

function facts(status: TailscaleStatus, on: boolean): KeyValueItem[] {
	const items: KeyValueItem[] = [];
	if (status.tailnet) items.push({ label: t("settings:remote.tailnet"), value: status.tailnet });
	if (status.login_name) items.push({ label: t("settings:remote.account"), value: status.login_name });
	if (status.tailscale_ip) items.push({ label: t("settings:remote.ip"), value: status.tailscale_ip, mono: true });
	if (status.hostname) items.push({ label: t("settings:remote.hostname"), value: status.hostname, mono: true });
	if (status.url && on) {
		items.push({
			label: t("settings:remote.url"),
			value: <ExternalLink href={status.url}>{status.url}</ExternalLink>,
			mono: true,
			copy: status.url,
		});
	}
	return items;
}

export function TailscaleCard({ tailscale, authReady }: TailscaleCardProps): VNode {
	const { status, loading, mode, configuring, error } = tailscale;
	const items = status?.installed ? facts(status, mode !== "off") : [];
	return (
		<Card
			title={t("settings:tailscale.title")}
			meta={t("settings:tailscale.description")}
			actions={
				status?.installed ? (
					<Badge tone="ok" dot>
						{t("settings:remote.installed")}
						{status.version ? ` v${status.version.split("-")[0]}` : ""}
					</Badge>
				) : undefined
			}
		>
			{loading && !status ? <Loading label={t("settings:tailscale.loadingSlowHint")} /> : null}
			{items.length > 0 ? <KeyValue items={items} /> : null}
			<RemoteError error={error} />
			{status?.passkey_warning && !configuring ? <Notice tone="warn">{status.passkey_warning}</Notice> : null}
			{status?.installed === false ? (
				<MissingCli
					cli="tailscale"
					installHref="https://tailscale.com/download"
					installLabel={t("onboarding:remote.installTailscale")}
					checking={loading}
					onRecheck={() => void tailscale.refresh()}
				/>
			) : null}
			{(loading && !status) || status?.installed === false ? null : (
				<>
					{status?.tailscale_up === false ? (
						<Notice tone="warn">
							<RichText text={t("settings:remote.tailscaleDown")} />
						</Notice>
					) : null}
					<ModeField
						modes={["off", "serve", "funnel"]}
						value={mode}
						busy={Boolean(configuring)}
						hint={configuring ? t("settings:tailscale.configuringMode", { mode: modeLabel(configuring) }) : undefined}
						onChange={(next) => void tailscale.setMode(next)}
					/>
					<Notice tone="warn">{t("settings:remote.funnelRisk")}</Notice>
					{authReady ? null : (
						<Notice
							tone="warn"
							actions={
								<Button size="sm" onClick={() => navigate(settingsPath("security"))}>
									{t("common:banners.setupAuthentication")}
								</Button>
							}
						>
							{t("onboarding:remote.funnelAuthWarning")}
						</Notice>
					)}
					{mode === "funnel" ? <Notice tone="warn">{t("settings:remote.funnelExposed")}</Notice> : null}
				</>
			)}
		</Card>
	);
}
