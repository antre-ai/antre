import type { ComponentChildren, VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { TextField } from "../../../components/ui/Input";
import { KeyValue } from "../../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { t } from "../../../i18n";
import { RemoteError } from "./RemoteParts";
import type { Tunnel } from "./remote-status";

interface TunnelCardProps {
	tunnel: Tunnel;
	authReady: boolean;
	title: string;
	intro: ComponentChildren;
	loadingLabel?: string;
	/** What it is for, beside its state. */
	use: string;
	stateLabel: string;
	toggleLabel: string;
	tokenId: string;
	tokenLabel: string;
	tokenPlaceholder: string;
	tokenHint: ComponentChildren;
	/** Under the field of the token. */
	tokenExtra?: ComponentChildren;
	hostId: string;
	hostLabel: string;
	hostPlaceholder: string;
	hostHint: string;
	/** Shown while the tunnel is on and nothing asks visitors who they are. */
	authWarning: string;
	saveLabel: string;
	savedMessage: string;
}

/** The form of a public tunnel. Turning it on or off applies at once; the fields apply with Save. */
function TunnelCard({ tunnel, authReady, ...texts }: TunnelCardProps): VNode {
	const { status, form, changeForm } = tunnel;

	function submit(event: Event): void {
		event.preventDefault();
		if (!tunnel.saving) void tunnel.save(texts.savedMessage);
	}

	if (!status) {
		return (
			<Card title={texts.title} meta={texts.intro}>
				{tunnel.loading ? <Loading label={texts.loadingLabel} /> : <RemoteError error={tunnel.loadError} />}
			</Card>
		);
	}

	return (
		<form onSubmit={submit}>
			<Card
				title={texts.title}
				meta={texts.intro}
				footer={
					<>
						<FormMessage success={tunnel.saved} />
						<Button type="submit" variant="primary" busy={tunnel.saving}>
							{tunnel.saving ? t("common:actions.saving") : texts.saveLabel}
						</Button>
					</>
				}
			>
				<div aria-live="polite">
					<Notice
						tone={form.enabled ? "ok" : "neutral"}
						title={texts.stateLabel}
						actions={
							<Button size="sm" busy={tunnel.saving} onClick={() => void tunnel.toggle()}>
								{tunnel.saving ? t("common:actions.saving") : texts.toggleLabel}
							</Button>
						}
					>
						{texts.use}
					</Notice>
				</div>
				<RemoteError error={tunnel.saveError ?? tunnel.loadError} />
				<TextField
					id={texts.tokenId}
					type="password"
					label={texts.tokenLabel}
					placeholder={texts.tokenPlaceholder}
					hint={texts.tokenHint}
					value={form.token}
					onInput={(token) => changeForm({ token })}
				/>
				{texts.tokenExtra}
				<TextField
					id={texts.hostId}
					label={texts.hostLabel}
					placeholder={texts.hostPlaceholder}
					hint={texts.hostHint}
					value={form.host}
					onInput={(host) => changeForm({ host })}
				/>
				{status.public_url ? (
					<KeyValue
						items={[
							{
								label: t("onboarding:remote.activeUrl"),
								value: <ExternalLink href={status.public_url}>{status.public_url}</ExternalLink>,
								mono: true,
								copy: status.public_url,
							},
						]}
					/>
				) : null}
				{status.passkey_warning ? <Notice tone="warn">{status.passkey_warning}</Notice> : null}
				{form.enabled && !authReady ? <Notice tone="warn">{texts.authWarning}</Notice> : null}
			</Card>
		</form>
	);
}

interface ProviderProps {
	tunnel: Tunnel;
	authReady: boolean;
}

/** Only marks the stored token: it goes away with the next save. */
function NgrokTokenDeletion({ tunnel }: { tunnel: Tunnel }): VNode {
	const { clearToken } = tunnel.form;

	async function toggle(): Promise<void> {
		if (clearToken) {
			tunnel.changeForm({ clearToken: false });
			return;
		}
		const confirmed = await confirmAction({
			title: t("settings:remote.deleteNgrokConfirm"),
			confirmLabel: t("settings:remote.deleteCurrentToken"),
			tone: "danger",
		});
		if (confirmed) tunnel.changeForm({ token: "", clearToken: true });
	}

	return (
		<div className="flex flex-col items-start gap-1 text-body">
			<Button variant="link" onClick={() => void toggle()}>
				{clearToken ? t("settings:remote.keepCurrentToken") : t("settings:remote.deleteCurrentToken")}
			</Button>
			{clearToken ? <p className="text-caption text-ink-muted">{t("settings:remote.tokenWillBeDeleted")}</p> : null}
		</div>
	);
}

export function NgrokCard({ tunnel, authReady }: ProviderProps): VNode {
	const source = tunnel.status?.authtoken_source;
	const on = tunnel.form.enabled;
	const sourceLabel =
		source === "config"
			? t("settings:remote.storedInConfig")
			: source === "env"
				? t("settings:remote.ngrokFromEnv")
				: t("settings:remote.noAuthtoken");
	return (
		<TunnelCard
			tunnel={tunnel}
			authReady={authReady}
			title="ngrok"
			intro={t("settings:remote.ngrokIntro")}
			loadingLabel={t("settings:tailscale.loadingSlowHint")}
			use={t("settings:remote.ngrokUse")}
			stateLabel={on ? t("onboarding:remote.ngrokEnabled") : t("onboarding:remote.ngrokDisabled")}
			toggleLabel={on ? t("onboarding:remote.disableNgrok") : t("onboarding:remote.enableNgrok")}
			tokenId="ngrok-authtoken"
			tokenLabel={t("onboarding:remote.authtoken")}
			tokenPlaceholder={source ? t("onboarding:remote.keepToken") : t("onboarding:remote.pasteNgrokToken")}
			tokenHint={
				<>
					<span className="block">{sourceLabel}</span>
					{t("onboarding:remote.authtokenFrom")}{" "}
					<ExternalLink href="https://dashboard.ngrok.com/get-started/your-authtoken">
						{t("onboarding:remote.ngrokDashboard")}
					</ExternalLink>
				</>
			}
			tokenExtra={source === "config" ? <NgrokTokenDeletion tunnel={tunnel} /> : null}
			hostId="ngrok-domain"
			hostLabel={t("settings:remote.reservedDomain")}
			hostPlaceholder="team-gateway.ngrok.app"
			hostHint={t("settings:remote.reservedDomainHint")}
			authWarning={t("settings:remote.ngrokAuthWarning")}
			saveLabel={t("settings:remote.saveNgrok")}
			savedMessage={t("settings:remote.ngrokApplied")}
		/>
	);
}

export function CloudflareCard({ tunnel, authReady }: ProviderProps): VNode {
	const source = tunnel.status?.token_source;
	const on = tunnel.form.enabled;
	return (
		<TunnelCard
			tunnel={tunnel}
			authReady={authReady}
			title="Cloudflare Tunnel"
			intro={<RichText text={t("settings:remote.cloudflareIntro")} />}
			use={t("settings:remote.cloudflareUse")}
			stateLabel={on ? t("onboarding:remote.cloudflareEnabled") : t("onboarding:remote.cloudflareDisabled")}
			toggleLabel={on ? t("onboarding:remote.disableCloudflare") : t("onboarding:remote.enableCloudflare")}
			tokenId="cloudflare-token"
			tokenLabel={t("onboarding:remote.tunnelToken")}
			tokenPlaceholder={source ? t("onboarding:remote.keepToken") : t("onboarding:remote.pasteCloudflareToken")}
			tokenHint={
				source === "config"
					? t("settings:remote.storedInConfig")
					: source === "env"
						? t("settings:remote.cloudflareFromEnv")
						: t("settings:remote.noToken")
			}
			hostId="cloudflare-hostname"
			hostLabel={t("settings:remote.hostname")}
			hostPlaceholder="antre.example.com"
			hostHint={t("settings:remote.hostnameHint")}
			authWarning={t("settings:remote.cloudflareAuthWarning")}
			saveLabel={t("settings:remote.saveCloudflare")}
			savedMessage={t("settings:remote.cfApplied")}
		/>
	);
}
