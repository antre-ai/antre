import type { VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Badge } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { t } from "../../../i18n";
import { MissingCli, ModeField, modeLabel, PasskeyWarning, RemoteError, StatusError } from "./RemoteParts";
import type { Mesh, RemoteMode, TailscaleStatus } from "./remote-status";

interface TailscaleCardProps {
	tailscale: Mesh<TailscaleStatus>;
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

export function TailscaleCard({ tailscale }: TailscaleCardProps): VNode {
	const { status, failure, loading, mode, configuring, error } = tailscale;
	const items = status?.installed ? facts(status, mode !== "off") : [];

	async function choose(next: RemoteMode): Promise<void> {
		if (next === "funnel") {
			const answer = await confirmAction({
				title: t("settings:remote.funnelConfirm"),
				text: t("settings:remote.funnelConfirmText"),
				confirmLabel: t("onboarding:remote.enableFunnel"),
			});
			if (!answer) return;
		}
		await tailscale.setMode(next);
	}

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
			{loading && !(status || failure) ? <Loading label={t("settings:tailscale.loadingSlowHint")} /> : null}
			{items.length > 0 ? <KeyValue items={items} /> : null}
			{error ? <RemoteError error={error} /> : <StatusError service="Tailscale" reader={tailscale} />}
			{status?.passkey_warning && !configuring ? (
				<PasskeyWarning text={status.passkey_warning} host={status.hostname} />
			) : null}
			{status?.installed === false ? (
				<MissingCli
					cli="tailscale"
					installHref="https://tailscale.com/download"
					installLabel={t("onboarding:remote.installTailscale")}
					checking={loading}
					onRecheck={() => void tailscale.refresh()}
				/>
			) : null}
			{status === null || status.installed === false ? null : (
				<>
					{status.tailscale_up === false ? (
						<Notice tone="warn">
							<RichText text={t("settings:remote.tailscaleDown")} />
						</Notice>
					) : null}
					<ModeField
						modes={[
							{ mode: "off", meta: t("settings:remote.tailscaleOffHint") },
							{ mode: "serve", meta: t("settings:remote.tailscaleServeHint") },
							{ mode: "funnel", meta: t("settings:remote.funnelRisk") },
						]}
						value={mode}
						configuring={configuring}
						hint={configuring ? t("settings:tailscale.configuringMode", { mode: modeLabel(configuring) }) : undefined}
						onChange={(next) => void choose(next)}
					/>
				</>
			)}
		</Card>
	);
}
