// ── Remote access step ────────────────────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { StatusDot } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { type Tab, TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { ErrorPanel, Step, StepActions } from "../shared";

// ── Types ───────────────────────────────────────────────────

export interface TailscaleStatus {
	installed?: boolean;
	tailscale_up?: boolean;
	mode?: string;
	url?: string;
	passkey_warning?: string;
	error?: string;
	[key: string]: unknown;
}

export interface NgrokStatus {
	enabled?: boolean;
	public_url?: string;
	domain?: string;
	authtoken_source?: string;
	passkey_warning?: string;
	[key: string]: unknown;
}

export interface NetbirdStatus {
	installed?: boolean;
	netbird_up?: boolean;
	mode?: string;
	url?: string;
	peer_ip?: string;
	dns_name?: string;
	error?: string;
	[key: string]: unknown;
}

export interface CloudflareTunnelStatus {
	enabled?: boolean;
	public_url?: string;
	hostname?: string;
	token_source?: string;
	passkey_warning?: string;
	error?: string;
	[key: string]: unknown;
}

interface NgrokForm {
	enabled: boolean;
	authtoken: string;
	domain: string;
}

interface CloudflareTunnelForm {
	enabled: boolean;
	token: string;
	hostname: string;
}

// ── Helpers ─────────────────────────────────────────────────

export function fetchRemoteAccessStatus(
	path: string,
	featureDisabledMessage: string,
): Promise<{ error?: string; feature_disabled?: boolean; [key: string]: unknown }> {
	return fetch(path)
		.then((response) => {
			const contentType = response.headers.get("content-type") || "";
			if (response.status === 404 || !contentType.includes("application/json")) {
				return {
					error: featureDisabledMessage,
					feature_disabled: true,
				};
			}
			return response.json() as Promise<Record<string, unknown>>;
		})
		.catch((err: Error) => ({
			error: err.message,
		}));
}

export function preferredPublicBaseUrl({
	cloudflareStatus,
	ngrokStatus,
	tailscaleStatus,
}: {
	cloudflareStatus?: CloudflareTunnelStatus | null;
	ngrokStatus: NgrokStatus | null;
	tailscaleStatus: TailscaleStatus | null;
}): string {
	const cloudflareUrl =
		cloudflareStatus?.enabled && typeof cloudflareStatus?.public_url === "string"
			? cloudflareStatus.public_url.trim()
			: "";
	if (cloudflareUrl) return cloudflareUrl;

	const ngrokUrl = typeof ngrokStatus?.public_url === "string" ? ngrokStatus.public_url.trim() : "";
	if (ngrokUrl) return ngrokUrl;

	const tailscaleUrl = typeof tailscaleStatus?.url === "string" ? tailscaleStatus.url.trim() : "";
	if (tailscaleStatus?.mode === "funnel" && tailscaleUrl) return tailscaleUrl;

	return "";
}

// ── Panel of one connector ──────────────────────────────────

type Connector = "tailscale" | "ngrok" | "netbird" | "cloudflare";

interface ConnectorPanelProps {
	intro: string;
	/** What is being loaded, while it is. */
	loading: string | null;
	enabled: boolean;
	/** "Tailscale Funnel is enabled." */
	state: string;
	url?: string | null;
	error: string | null;
	warning?: string | null;
	/** Its fields, its other warnings, its button. */
	children: ComponentChildren;
}

function ConnectorPanel({ intro, loading, enabled, state, url, error, warning, children }: ConnectorPanelProps): VNode {
	return (
		<>
			<p className="text-small text-ink-muted">{intro}</p>
			{loading ? (
				<Loading label={loading} />
			) : (
				<div className="flex items-center gap-2 text-body text-ink-strong">
					<StatusDot tone={enabled ? "ok" : "neutral"} />
					{state}
				</div>
			)}
			{url ? (
				<ExternalLink href={url} className="self-start break-all">
					{url}
				</ExternalLink>
			) : null}
			{error ? <ErrorPanel message={error} /> : null}
			{warning ? <Notice tone="warn">{warning}</Notice> : null}
			{children}
		</>
	);
}

// ── RemoteAccessStep ────────────────────────────────────────

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: onboarding remote access manages multiple endpoint integrations
export function RemoteAccessStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }): VNode {
	const [remoteTab, setRemoteTab] = useState<Connector>("tailscale");
	const [authReady, setAuthReady] = useState(false);
	const [tsStatus, setTsStatus] = useState<TailscaleStatus | null>(null);
	const [tsError, setTsError] = useState<string | null>(null);
	const [tsWarning, setTsWarning] = useState<string | null>(null);
	const [tsLoading, setTsLoading] = useState(true);
	const [configuringTailscale, setConfiguringTailscale] = useState(false);
	const [ngStatus, setNgStatus] = useState<NgrokStatus | null>(null);
	const [ngError, setNgError] = useState<string | null>(null);
	const [ngLoading, setNgLoading] = useState(true);
	const [ngSaving, setNgSaving] = useState(false);
	const [ngMsg, setNgMsg] = useState<string | null>(null);
	const [nbStatus, setNbStatus] = useState<NetbirdStatus | null>(null);
	const [nbError, setNbError] = useState<string | null>(null);
	const [nbLoading, setNbLoading] = useState(true);
	const [nbConfiguring, setNbConfiguring] = useState(false);
	const [cfStatus, setCfStatus] = useState<CloudflareTunnelStatus | null>(null);
	const [cfError, setCfError] = useState<string | null>(null);
	const [cfLoading, setCfLoading] = useState(true);
	const [cfSaving, setCfSaving] = useState(false);
	const [cfMsg, setCfMsg] = useState<string | null>(null);
	const [ngForm, setNgForm] = useState<NgrokForm>({
		enabled: false,
		authtoken: "",
		domain: "",
	});
	const [cfForm, setCfForm] = useState<CloudflareTunnelForm>({
		enabled: false,
		token: "",
		hostname: "",
	});

	function loadAuthStatus(): Promise<void> {
		return fetch("/api/auth/status")
			.then((response) => (response.ok ? (response.json() as Promise<Record<string, unknown>>) : null))
			.then((data) => {
				const ready = data?.auth_disabled ? false : data?.has_password === true;
				setAuthReady(ready);
			})
			.catch(() => {
				setAuthReady(false);
			});
	}

	function loadTailscaleStatus(): Promise<void> {
		setTsLoading(true);
		return fetchRemoteAccessStatus("/api/tailscale/status", t("onboarding:remote.tailscaleNotBuilt"))
			.then((data) => {
				setTsStatus(data?.feature_disabled ? null : (data as TailscaleStatus));
				setTsError(data?.error || null);
				setTsWarning((data as TailscaleStatus)?.passkey_warning || null);
				setTsLoading(false);
			})
			.catch((err: Error) => {
				setTsError(err.message);
				setTsLoading(false);
			});
	}

	function loadNgrokStatus(): Promise<void> {
		setNgLoading(true);
		return fetchRemoteAccessStatus("/api/ngrok/status", t("onboarding:remote.ngrokNotBuilt"))
			.then((data) => {
				setNgStatus(data?.feature_disabled ? null : (data as NgrokStatus));
				setNgError(data?.error || null);
				setNgLoading(false);
				setNgForm((current) => ({
					enabled: Boolean(data?.enabled),
					authtoken: current.authtoken,
					domain: current.domain || (data?.domain as string) || "",
				}));
			})
			.catch((err: Error) => {
				setNgError(err.message);
				setNgLoading(false);
			});
	}

	function loadNetbirdStatus(): Promise<void> {
		setNbLoading(true);
		return fetchRemoteAccessStatus("/api/netbird/status", t("onboarding:remote.netbirdNotBuilt"))
			.then((data) => {
				setNbStatus(data?.feature_disabled ? null : (data as NetbirdStatus));
				setNbError(data?.error || null);
				setNbLoading(false);
			})
			.catch((err: Error) => {
				setNbError(err.message);
				setNbLoading(false);
			});
	}

	function loadCloudflareTunnelStatus(): Promise<void> {
		setCfLoading(true);
		return fetchRemoteAccessStatus("/api/cloudflare-tunnel/status", t("onboarding:remote.cloudflareNotBuilt"))
			.then((data) => {
				setCfStatus(data?.feature_disabled ? null : (data as CloudflareTunnelStatus));
				setCfError(data?.error || null);
				setCfLoading(false);
				setCfForm((current) => ({
					enabled: Boolean(data?.enabled),
					token: current.token,
					hostname: current.hostname || (data?.hostname as string) || "",
				}));
			})
			.catch((err: Error) => {
				setCfError(err.message);
				setCfLoading(false);
			});
	}

	useEffect(() => {
		loadAuthStatus();
		loadTailscaleStatus();
		loadNgrokStatus();
		loadNetbirdStatus();
		loadCloudflareTunnelStatus();
	}, []);

	function setTailscaleMode(mode: string): void {
		setConfiguringTailscale(true);
		setTsError(null);
		setTsWarning(null);
		fetch("/api/tailscale/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode }),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				if (!ok || data.error) {
					setTsError((data.error as string) || t("onboarding:remote.tailscaleFailed"));
				} else {
					setTsWarning((data.passkey_warning as string) || null);
					loadTailscaleStatus();
				}
				setConfiguringTailscale(false);
			})
			.catch((err: Error) => {
				setTsError(err.message);
				setConfiguringTailscale(false);
			});
	}

	function toggleTailscaleFunnel(): void {
		const nextMode = tsStatus?.mode === "funnel" ? "off" : "funnel";
		setTailscaleMode(nextMode);
	}

	function applyNgrokConfig(nextForm: NgrokForm, successMessage: string): void {
		setNgSaving(true);
		setNgError(null);
		setNgMsg(null);
		fetch("/api/ngrok/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled: nextForm.enabled,
				authtoken: nextForm.authtoken,
				clear_authtoken: false,
				domain: nextForm.domain,
			}),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				setNgSaving(false);
				if (!ok || data.error) {
					setNgError((data.error as string) || t("onboarding:remote.ngrokFailed"));
					return;
				}

				const status = (data.status as NgrokStatus) || null;
				setNgMsg(successMessage);
				setNgStatus(status);
				setNgForm({
					enabled: Boolean(status?.enabled),
					authtoken: "",
					domain: status?.domain || nextForm.domain || "",
				});
			})
			.catch((err: Error) => {
				setNgSaving(false);
				setNgError(err.message);
			});
	}

	function toggleNgrokEnabled(): void {
		const nextForm = {
			...ngForm,
			enabled: !ngForm.enabled,
		};
		setNgForm(nextForm);
		applyNgrokConfig(
			nextForm,
			nextForm.enabled ? t("onboarding:remote.ngrokEnabled") : t("onboarding:remote.ngrokDisabled"),
		);
	}

	function setNetbirdMode(mode: string): void {
		setNbConfiguring(true);
		setNbError(null);
		fetch("/api/netbird/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode }),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				setNbConfiguring(false);
				if (!ok || data.error) {
					setNbError((data.error as string) || t("onboarding:remote.netbirdFailed"));
					return;
				}

				loadNetbirdStatus();
			})
			.catch((err: Error) => {
				setNbConfiguring(false);
				setNbError(err.message);
			});
	}

	function toggleNetbirdServe(): void {
		setNetbirdMode(nbStatus?.mode === "serve" ? "off" : "serve");
	}

	function applyCloudflareTunnelConfig(nextForm: CloudflareTunnelForm, successMessage: string): void {
		setCfSaving(true);
		setCfError(null);
		setCfMsg(null);
		fetch("/api/cloudflare-tunnel/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled: nextForm.enabled,
				token: nextForm.token,
				clear_token: false,
				hostname: nextForm.hostname,
			}),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				setCfSaving(false);
				if (!ok || data.error) {
					setCfError((data.error as string) || t("onboarding:remote.cloudflareFailed"));
					return;
				}

				const status = (data.status as CloudflareTunnelStatus) || null;
				setCfMsg(successMessage);
				setCfStatus(status);
				setCfForm({
					enabled: Boolean(status?.enabled),
					token: "",
					hostname: status?.hostname || nextForm.hostname || "",
				});
			})
			.catch((err: Error) => {
				setCfSaving(false);
				setCfError(err.message);
			});
	}

	function toggleCloudflareTunnelEnabled(): void {
		const nextForm = {
			...cfForm,
			enabled: !cfForm.enabled,
		};
		setCfForm(nextForm);
		applyCloudflareTunnelConfig(
			nextForm,
			nextForm.enabled ? t("onboarding:remote.cloudflareEnabled") : t("onboarding:remote.cloudflareDisabled"),
		);
	}

	const tailscaleAvailable = tsStatus !== null;
	const tailscaleFunnelEnabled = tsStatus?.mode === "funnel";
	const tailscaleInstalled = tsStatus?.installed !== false;
	const tailscaleBlocked = !(tailscaleAvailable && tailscaleInstalled) || tsStatus?.tailscale_up === false;
	const ngrokAvailable = ngStatus !== null;
	const netbirdAvailable = nbStatus !== null;
	const netbirdServeEnabled = nbStatus?.mode === "serve";
	const netbirdInstalled = nbStatus?.installed !== false;
	const netbirdBlocked = !(netbirdAvailable && netbirdInstalled) || nbStatus?.netbird_up === false;
	const cloudflareAvailable = cfStatus !== null;
	const activePublicUrl = preferredPublicBaseUrl({
		cloudflareStatus: cfStatus,
		ngrokStatus: ngStatus,
		tailscaleStatus: tsStatus,
	});

	const tab = (id: Connector, label: string, enabled: boolean): Tab<Connector> => ({
		id,
		label,
		dot: enabled ? { label: t("common:status.enabled"), tone: "ok" } : undefined,
	});

	return (
		<Step title={t("onboarding:remote.title")} description={t("onboarding:remote.description")}>
			{activePublicUrl ? (
				<Notice tone="neutral" title={t("onboarding:remote.activeUrl")}>
					<ExternalLink href={activePublicUrl} className="break-all">
						{activePublicUrl}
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
					tab("tailscale", "Tailscale", !tsLoading && tailscaleFunnelEnabled),
					tab("ngrok", "ngrok", !ngLoading && ngForm.enabled),
					tab("netbird", "NetBird", !nbLoading && netbirdServeEnabled),
					tab("cloudflare", "Cloudflare", !cfLoading && cfForm.enabled),
				]}
				active={remoteTab}
				onChange={setRemoteTab}
			/>

			<TabPanel idBase="remote-access" tab={remoteTab} className="flex flex-col gap-4">
				{remoteTab === "tailscale" && (
					<ConnectorPanel
						intro={t("onboarding:remote.tailscaleIntro")}
						loading={tsLoading ? t("onboarding:remote.loadingTailscale") : null}
						enabled={tailscaleFunnelEnabled}
						state={
							tailscaleFunnelEnabled ? t("onboarding:remote.funnelEnabled") : t("onboarding:remote.funnelDisabled")
						}
						url={tailscaleFunnelEnabled ? tsStatus?.url : null}
						error={tsError}
						warning={tsWarning}
					>
						{tsStatus?.installed === false ? (
							<ButtonLink href="https://tailscale.com/download" external className="self-start">
								{t("onboarding:remote.installTailscale")}
							</ButtonLink>
						) : null}
						{tsStatus?.tailscale_up === false ? (
							<Notice tone="warn">{t("onboarding:remote.startTailscale")}</Notice>
						) : null}
						{authReady ? null : <Notice tone="warn">{t("onboarding:remote.funnelAuthWarning")}</Notice>}
						<Button
							className="self-start"
							busy={configuringTailscale}
							disabled={tsLoading || tailscaleBlocked}
							onClick={toggleTailscaleFunnel}
						>
							{configuringTailscale
								? t("onboarding:remote.applying")
								: tailscaleFunnelEnabled
									? t("onboarding:remote.disableFunnel")
									: t("onboarding:remote.enableFunnel")}
						</Button>
					</ConnectorPanel>
				)}

				{remoteTab === "ngrok" && (
					<ConnectorPanel
						intro={t("onboarding:remote.ngrokIntro")}
						loading={ngLoading ? t("onboarding:remote.loadingNgrok") : null}
						enabled={ngForm.enabled}
						state={ngForm.enabled ? t("onboarding:remote.ngrokEnabled") : t("onboarding:remote.ngrokDisabled")}
						url={ngStatus?.public_url}
						error={ngError}
						warning={ngStatus?.passkey_warning}
					>
						<TextField
							id="onboarding-ngrok-authtoken"
							type="password"
							mono
							label={t("onboarding:remote.authtoken")}
							placeholder={
								ngStatus?.authtoken_source ? t("onboarding:remote.keepToken") : t("onboarding:remote.pasteNgrokToken")
							}
							value={ngForm.authtoken}
							onInput={(authtoken) => setNgForm({ ...ngForm, authtoken })}
							hint={
								<>
									{t("onboarding:remote.authtokenFrom")}{" "}
									<ExternalLink href="https://dashboard.ngrok.com/get-started/your-authtoken">
										{t("onboarding:remote.ngrokDashboard")}
									</ExternalLink>
									.
								</>
							}
						/>
						<TextField
							id="onboarding-ngrok-domain"
							mono
							label={t("onboarding:remote.reservedDomain")}
							hint={t("onboarding:remote.reservedDomainHint")}
							placeholder="team-gateway.ngrok.app"
							value={ngForm.domain}
							onInput={(domain) => setNgForm({ ...ngForm, domain })}
						/>
						<Actions>
							<Button busy={ngSaving} disabled={!ngrokAvailable || ngLoading} onClick={toggleNgrokEnabled}>
								{ngSaving
									? t("onboarding:remote.applying")
									: ngForm.enabled
										? t("onboarding:remote.disableNgrok")
										: t("onboarding:remote.enableNgrok")}
							</Button>
							<FormMessage success={ngMsg} />
						</Actions>
					</ConnectorPanel>
				)}

				{remoteTab === "netbird" && (
					<ConnectorPanel
						intro={t("onboarding:remote.netbirdIntro")}
						loading={nbLoading ? t("onboarding:remote.loadingNetbird") : null}
						enabled={netbirdServeEnabled}
						state={netbirdServeEnabled ? t("onboarding:remote.netbirdEnabled") : t("onboarding:remote.netbirdDisabled")}
						url={nbStatus?.url}
						error={nbError}
					>
						{nbStatus?.installed === false ? (
							<ButtonLink href="https://docs.netbird.io/how-to/installation" external className="self-start">
								{t("onboarding:remote.installNetbird")}
							</ButtonLink>
						) : null}
						{nbStatus?.netbird_up === false ? (
							<Notice tone="warn">
								{t("onboarding:remote.netbirdConnectBefore")} <code className="font-code">netbird up</code>{" "}
								{t("onboarding:remote.netbirdConnectAfter")}
							</Notice>
						) : null}
						<Button
							className="self-start"
							busy={nbConfiguring}
							disabled={nbLoading || netbirdBlocked}
							onClick={toggleNetbirdServe}
						>
							{nbConfiguring
								? t("onboarding:remote.applying")
								: netbirdServeEnabled
									? t("onboarding:remote.disableNetbird")
									: t("onboarding:remote.enableNetbird")}
						</Button>
					</ConnectorPanel>
				)}

				{remoteTab === "cloudflare" && (
					<ConnectorPanel
						intro={t("onboarding:remote.cloudflareIntro")}
						loading={cfLoading ? t("onboarding:remote.loadingCloudflare") : null}
						enabled={cfForm.enabled}
						state={
							cfForm.enabled ? t("onboarding:remote.cloudflareEnabled") : t("onboarding:remote.cloudflareDisabled")
						}
						url={cfStatus?.public_url}
						error={cfError}
						warning={cfStatus?.passkey_warning}
					>
						<TextField
							id="onboarding-cloudflare-token"
							type="password"
							mono
							label={t("onboarding:remote.tunnelToken")}
							placeholder={
								cfStatus?.token_source ? t("onboarding:remote.keepToken") : t("onboarding:remote.pasteCloudflareToken")
							}
							value={cfForm.token}
							onInput={(token) => setCfForm({ ...cfForm, token })}
						/>
						<TextField
							id="onboarding-cloudflare-hostname"
							mono
							label={t("onboarding:remote.publicHostname")}
							hint={t("onboarding:remote.publicHostnameHint")}
							placeholder="antre.example.com"
							value={cfForm.hostname}
							onInput={(hostname) => setCfForm({ ...cfForm, hostname })}
						/>
						{authReady ? null : <Notice tone="warn">{t("onboarding:remote.visitorsSetupWarning")}</Notice>}
						<Actions>
							<Button
								busy={cfSaving}
								disabled={!cloudflareAvailable || cfLoading}
								onClick={toggleCloudflareTunnelEnabled}
							>
								{cfSaving
									? t("onboarding:remote.applying")
									: cfForm.enabled
										? t("onboarding:remote.disableCloudflare")
										: t("onboarding:remote.enableCloudflare")}
							</Button>
							<FormMessage success={cfMsg} />
						</Actions>
					</ConnectorPanel>
				)}
			</TabPanel>

			<StepActions onBack={onBack} onSkip={onNext}>
				<Button variant="primary" size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
