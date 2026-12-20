// ── Remote access step ────────────────────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { StatusDot } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { type FormErrors, useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { type Tab, TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import {
	type Mesh,
	type NetbirdStatus,
	publicAddress,
	type StatusReader,
	type TailscaleStatus,
	type Tunnel,
	useAuthReady,
	useCloudflare,
	useNetbird,
	useNgrok,
	useTailscale,
} from "../../pages/sections/remote/remote-status";
import { StatusNotice } from "../../pages/sections/remote/StatusNotice";
import { ErrorPanel, Step, StepActions } from "../shared";

type Connector = "tailscale" | "ngrok" | "netbird" | "cloudflare";

/** Why a tool of this machine cannot be turned on or off for now. */
function missingTool(name: string, installed?: boolean, running?: boolean): string | undefined {
	if (installed === false) return t("onboarding:remote.installFirst", { name });
	if (running === false) return t("onboarding:remote.startFirst", { name });
	return undefined;
}

// ── Panel of one connector ──────────────────────────────────

interface ConnectorPanelProps {
	connector: StatusReader<object>;
	/** The name of the service. */
	service: string;
	enabled: boolean;
	texts: {
		intro: string;
		loading: string;
		/** "Tailscale Funnel is enabled." */
		on: string;
		off: string;
		turnOn: string;
		turnOff: string;
	};
	url?: string;
	error: string | null;
	warning?: string;
	/** It is being turned on or off. */
	busy: boolean;
	blocked?: string;
	onToggle: () => void;
	/** Its fields and its other warnings. */
	children?: ComponentChildren;
}

function ConnectorPanel({
	connector,
	service,
	enabled,
	texts,
	url,
	error,
	warning,
	busy,
	blocked,
	onToggle,
	children,
}: ConnectorPanelProps): VNode {
	const { status, failure } = connector;
	const loading = connector.loading && !failure;
	const unknown = status ? blocked : failure?.reason;
	return (
		<>
			<p className="text-small text-ink-muted">{texts.intro}</p>
			<div className="text-body text-ink-strong">
				{loading ? <Loading label={texts.loading} /> : null}
				<StatusDot tone={enabled ? "ok" : "neutral"}>{loading ? "" : enabled ? texts.on : texts.off}</StatusDot>
			</div>
			{url ? (
				<ExternalLink href={url} className="self-start break-all">
					{url}
				</ExternalLink>
			) : null}
			{error ? <ErrorPanel message={error} /> : <StatusNotice service={service} reader={connector} />}
			{warning ? <Notice tone="warn">{warning}</Notice> : null}
			{children}
			<Button
				className="self-start"
				busy={busy}
				disabledReason={loading ? t("common:status.loading") : unknown}
				onClick={onToggle}
			>
				{busy ? t("onboarding:remote.applying") : enabled ? texts.turnOff : texts.turnOn}
			</Button>
		</>
	);
}

function InstallLink({ href, children }: { href: string; children: string }): VNode {
	return (
		<ButtonLink href={href} external className="self-start">
			{children}
		</ButtonLink>
	);
}

function TailscalePanel({ tailscale, authReady }: { tailscale: Mesh<TailscaleStatus>; authReady: boolean }): VNode {
	const { status, loading, mode, configuring, error } = tailscale;
	const enabled = mode === "funnel";
	const isInstalled = status?.installed !== false;
	const blocked = missingTool("Tailscale", status?.installed, status?.tailscale_up);
	return (
		<ConnectorPanel
			connector={tailscale}
			service="Tailscale"
			enabled={enabled}
			texts={{
				intro: t("onboarding:remote.tailscaleIntro"),
				loading: t("onboarding:remote.loadingTailscale"),
				on: t("onboarding:remote.funnelEnabled"),
				off: t("onboarding:remote.funnelDisabled"),
				turnOn: t("onboarding:remote.enableFunnel"),
				turnOff: t("onboarding:remote.disableFunnel"),
			}}
			url={enabled ? status?.url : undefined}
			error={error}
			warning={status?.passkey_warning}
			busy={!!configuring}
			blocked={blocked}
			onToggle={() => void tailscale.setMode(enabled ? "off" : "funnel")}
		>
			{isInstalled ? null : (
				<InstallLink href="https://tailscale.com/download">{t("onboarding:remote.installTailscale")}</InstallLink>
			)}
			{isInstalled && status?.tailscale_up === false ? (
				<Notice tone="warn">{t("onboarding:remote.startTailscale")}</Notice>
			) : null}
			{authReady || !status || loading || blocked ? null : (
				<Notice tone="warn">
					{enabled ? t("onboarding:remote.visitorsSetupWarning") : t("onboarding:remote.funnelAuthWarning")}
				</Notice>
			)}
		</ConnectorPanel>
	);
}

function NetbirdPanel({ netbird }: { netbird: Mesh<NetbirdStatus> }): VNode {
	const { status, mode, configuring, error } = netbird;
	const enabled = mode === "serve";
	return (
		<ConnectorPanel
			connector={netbird}
			service="NetBird"
			enabled={enabled}
			texts={{
				intro: t("onboarding:remote.netbirdIntro"),
				loading: t("onboarding:remote.loadingNetbird"),
				on: t("onboarding:remote.netbirdEnabled"),
				off: t("onboarding:remote.netbirdDisabled"),
				turnOn: t("onboarding:remote.enableNetbird"),
				turnOff: t("onboarding:remote.disableNetbird"),
			}}
			url={status?.url}
			error={error}
			busy={!!configuring}
			blocked={missingTool("NetBird", status?.installed, status?.netbird_up)}
			onToggle={() => void netbird.setMode(enabled ? "off" : "serve")}
		>
			{status?.installed === false ? (
				<InstallLink href="https://docs.netbird.io/how-to/installation">
					{t("onboarding:remote.installNetbird")}
				</InstallLink>
			) : null}
			{status?.netbird_up === false ? (
				<Notice tone="warn">
					<RichText text={t("onboarding:remote.netbirdConnect")} />
				</Notice>
			) : null}
		</ConnectorPanel>
	);
}

interface TunnelPanelProps {
	tunnel: Tunnel;
	errors: FormErrors;
}

function tunnelState({ status, saveError, saving }: Tunnel) {
	return {
		// What the server says, never what was asked of it: a refusal changes nothing.
		enabled: status?.enabled === true,
		url: status?.public_url,
		error: saveError,
		warning: status?.passkey_warning,
		busy: saving,
	};
}

function NgrokPanel({ tunnel, errors }: TunnelPanelProps): VNode {
	const { form, changeForm, status } = tunnel;
	const state = tunnelState(tunnel);
	const hasToken = !!status?.authtoken_source;
	const token = errors.field("ngrok-authtoken");
	const tokenSource = (
		<RichText
			text={t("onboarding:remote.authtokenFrom")}
			href="https://dashboard.ngrok.com/get-started/your-authtoken"
		/>
	);

	function toggle(): void {
		const isMissing = !(state.enabled || form.token.trim() || hasToken);
		if (errors.accept({ "ngrok-authtoken": isMissing ? t("onboarding:remote.ngrokTokenFirst") : null })) {
			void tunnel.toggle();
		}
	}

	return (
		<ConnectorPanel
			connector={tunnel}
			service="ngrok"
			{...state}
			texts={{
				intro: t("onboarding:remote.ngrokIntro"),
				loading: t("onboarding:remote.loadingNgrok"),
				on: t("onboarding:remote.ngrokEnabled"),
				off: t("onboarding:remote.ngrokDisabled"),
				turnOn: t("onboarding:remote.enableNgrok"),
				turnOff: t("onboarding:remote.disableNgrok"),
			}}
			onToggle={toggle}
		>
			<TextField
				id={token.id}
				type="password"
				mono
				label={t("onboarding:remote.authtoken")}
				placeholder={hasToken ? undefined : t("onboarding:remote.pasteNgrokToken")}
				value={form.token}
				onInput={(typed) => changeForm({ token: typed })}
				error={
					token.error ? (
						<>
							<span className="block">{token.error}</span>
							{tokenSource}
						</>
					) : undefined
				}
				hint={
					<>
						{hasToken ? <span className="block">{t("onboarding:remote.keepToken")}</span> : null}
						{tokenSource}
					</>
				}
			/>
			<TextField
				id="onboarding-ngrok-domain"
				mono
				label={t("onboarding:remote.reservedDomain")}
				hint={t("onboarding:remote.reservedDomainHint")}
				placeholder="team-gateway.ngrok.app"
				value={form.host}
				onInput={(host) => changeForm({ host })}
			/>
		</ConnectorPanel>
	);
}

function CloudflarePanel({ tunnel, errors, authReady }: TunnelPanelProps & { authReady: boolean }): VNode {
	const { form, changeForm, status } = tunnel;
	const state = tunnelState(tunnel);
	const hasToken = !!status?.token_source;

	function toggle(): void {
		const isMissing = !(state.enabled || form.token.trim() || hasToken);
		if (errors.accept({ "cloudflare-token": isMissing ? t("onboarding:remote.tunnelTokenFirst") : null })) {
			void tunnel.toggle();
		}
	}

	return (
		<ConnectorPanel
			connector={tunnel}
			service="Cloudflare"
			{...state}
			texts={{
				intro: t("onboarding:remote.cloudflareIntro"),
				loading: t("onboarding:remote.loadingCloudflare"),
				on: t("onboarding:remote.cloudflareEnabled"),
				off: t("onboarding:remote.cloudflareDisabled"),
				turnOn: t("onboarding:remote.enableCloudflare"),
				turnOff: t("onboarding:remote.disableCloudflare"),
			}}
			onToggle={toggle}
		>
			<TextField
				{...errors.field("cloudflare-token")}
				type="password"
				mono
				label={t("onboarding:remote.tunnelToken")}
				placeholder={hasToken ? undefined : t("onboarding:remote.pasteCloudflareToken")}
				hint={hasToken ? t("onboarding:remote.keepToken") : undefined}
				value={form.token}
				onInput={(token) => changeForm({ token })}
			/>
			<TextField
				id="onboarding-cloudflare-hostname"
				mono
				label={t("onboarding:remote.publicHostname")}
				hint={t("onboarding:remote.publicHostnameHint")}
				placeholder="antre.example.com"
				value={form.host}
				onInput={(host) => changeForm({ host })}
			/>
			{authReady ? null : <Notice tone="warn">{t("onboarding:remote.visitorsSetupWarning")}</Notice>}
		</ConnectorPanel>
	);
}

// ── RemoteAccessStep ────────────────────────────────────────

export function RemoteAccessStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }): VNode {
	const [active, setActive] = useState<Connector>("tailscale");
	const authReady = useAuthReady() !== false;
	const tailscale = useTailscale(t("onboarding:remote.tailscaleNotBuilt"));
	const ngrok = useNgrok(t("onboarding:remote.ngrokNotBuilt"));
	const netbird = useNetbird(t("onboarding:remote.netbirdNotBuilt"));
	const cloudflare = useCloudflare(t("onboarding:remote.cloudflareNotBuilt"));
	const errors = useFormErrors("onboarding");
	const publicUrl = publicAddress(cloudflare, ngrok, tailscale);

	const tab = (id: Connector, label: string, enabled: boolean): Tab<Connector> => ({
		id,
		label,
		dot: enabled ? { label: t("common:status.enabled"), tone: "ok" } : undefined,
	});

	return (
		<Step title={t("onboarding:remote.title")} description={t("onboarding:remote.description")}>
			{publicUrl ? (
				<Notice tone="neutral" title={t("onboarding:remote.activeUrl")}>
					<ExternalLink href={publicUrl} className="break-all">
						{publicUrl}
					</ExternalLink>
					<div>{t("onboarding:remote.teamsPrefill")}</div>
				</Notice>
			) : (
				<Notice tone="neutral">{t("onboarding:remote.teamsNeedsUrl")}</Notice>
			)}

			<TabBar<Connector>
				label={t("onboarding:remote.title")}
				idBase="remote-access"
				tabs={[
					tab("tailscale", "Tailscale", tailscale.mode === "funnel"),
					tab("ngrok", "ngrok", ngrok.status?.enabled === true),
					tab("netbird", "NetBird", netbird.mode === "serve"),
					tab("cloudflare", "Cloudflare", cloudflare.status?.enabled === true),
				]}
				active={active}
				onChange={setActive}
			/>

			<TabPanel idBase="remote-access" tab={active} className="flex flex-col gap-4">
				{active === "tailscale" ? <TailscalePanel tailscale={tailscale} authReady={authReady} /> : null}
				{active === "ngrok" ? <NgrokPanel tunnel={ngrok} errors={errors} /> : null}
				{active === "netbird" ? <NetbirdPanel netbird={netbird} /> : null}
				{active === "cloudflare" ? <CloudflarePanel tunnel={cloudflare} errors={errors} authReady={authReady} /> : null}
			</TabPanel>

			<StepActions onBack={onBack} onSkip={onNext}>
				<Button variant="primary" size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
