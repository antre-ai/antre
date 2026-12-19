// ── Remote access step ────────────────────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { StatusDot } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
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
	authtoken: string;
	domain: string;
}

interface CloudflareTunnelForm {
	token: string;
	hostname: string;
}

const NGROK_TOKEN_ID = "onboarding-ngrok-authtoken";
const CLOUDFLARE_TOKEN_ID = "onboarding-cloudflare-token";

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

interface ConnectorState {
	name?: string;
	loading: boolean;
	/** The server said how the connector is. */
	known: boolean;
	error: string | null;
	installed?: boolean;
	running?: boolean;
}

/** Why the connector cannot be turned on or off for now. */
function blockedReason({
	name,
	loading,
	known,
	error,
	installed = true,
	running = true,
}: ConnectorState): string | undefined {
	if (loading) return t("common:status.loading");
	if (!known) return error ?? undefined;
	if (!installed) return t("onboarding:remote.installFirst", { name });
	if (!running) return t("onboarding:remote.startFirst", { name });
	return undefined;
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
			<div aria-live="polite">
				{loading ? (
					<Loading label={loading} />
				) : (
					<div className="flex items-center gap-2 text-body text-ink-strong">
						<StatusDot tone={enabled ? "ok" : "neutral"} />
						{state}
					</div>
				)}
			</div>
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
	const [nbStatus, setNbStatus] = useState<NetbirdStatus | null>(null);
	const [nbError, setNbError] = useState<string | null>(null);
	const [nbLoading, setNbLoading] = useState(true);
	const [nbConfiguring, setNbConfiguring] = useState(false);
	const [cfStatus, setCfStatus] = useState<CloudflareTunnelStatus | null>(null);
	const [cfError, setCfError] = useState<string | null>(null);
	const [cfLoading, setCfLoading] = useState(true);
	const [cfSaving, setCfSaving] = useState(false);
	const [ngTokenError, setNgTokenError] = useState<string | null>(null);
	const [cfTokenError, setCfTokenError] = useState<string | null>(null);
	const [ngForm, setNgForm] = useState<NgrokForm>({
		authtoken: "",
		domain: "",
	});
	const [cfForm, setCfForm] = useState<CloudflareTunnelForm>({
		token: "",
		hostname: "",
	});

	// What the server says, never what was asked of it: a refusal changes nothing.
	const ngrokEnabled = ngStatus?.enabled === true;
	const cloudflareEnabled = cfStatus?.enabled === true;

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

	function toggleNgrok(): void {
		const enabled = !ngrokEnabled;
		if (enabled && !(ngForm.authtoken.trim() || ngStatus?.authtoken_source)) {
			setNgTokenError(t("onboarding:remote.ngrokTokenFirst"));
			document.getElementById(NGROK_TOKEN_ID)?.focus();
			return;
		}
		setNgSaving(true);
		setNgError(null);
		fetch("/api/ngrok/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled,
				authtoken: ngForm.authtoken,
				clear_authtoken: false,
				domain: ngForm.domain,
			}),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				setNgSaving(false);
				const status = data.status as NgrokStatus | undefined;
				if (status) setNgStatus(status);
				if (!ok || data.error) {
					setNgError((data.error as string) || t("onboarding:remote.ngrokFailed"));
					return;
				}
				setNgForm((current) => ({ authtoken: "", domain: status?.domain || current.domain }));
			})
			.catch((err: Error) => {
				setNgSaving(false);
				setNgError(err.message);
			});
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

	function toggleCloudflareTunnel(): void {
		const enabled = !cloudflareEnabled;
		if (enabled && !(cfForm.token.trim() || cfStatus?.token_source)) {
			setCfTokenError(t("onboarding:remote.tunnelTokenFirst"));
			document.getElementById(CLOUDFLARE_TOKEN_ID)?.focus();
			return;
		}
		setCfSaving(true);
		setCfError(null);
		fetch("/api/cloudflare-tunnel/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled,
				token: cfForm.token,
				clear_token: false,
				hostname: cfForm.hostname,
			}),
		})
			.then((response) =>
				(response.json() as Promise<Record<string, unknown>>)
					.catch((): Record<string, unknown> => ({}))
					.then((data) => ({ ok: response.ok, data })),
			)
			.then(({ ok, data }) => {
				setCfSaving(false);
				const status = data.status as CloudflareTunnelStatus | undefined;
				if (status) setCfStatus(status);
				if (!ok || data.error) {
					setCfError((data.error as string) || t("onboarding:remote.cloudflareFailed"));
					return;
				}
				setCfForm((current) => ({ token: "", hostname: status?.hostname || current.hostname }));
			})
			.catch((err: Error) => {
				setCfSaving(false);
				setCfError(err.message);
			});
	}

	const tailscaleFunnelEnabled = tsStatus?.mode === "funnel";
	const tailscaleInstalled = tsStatus?.installed !== false;
	const funnelBlocked = blockedReason({
		name: "Tailscale",
		loading: tsLoading,
		known: tsStatus !== null,
		error: tsError,
		installed: tailscaleInstalled,
		running: tsStatus?.tailscale_up !== false,
	});
	const ngrokTokenSource = (
		<>
			{t("onboarding:remote.authtokenFrom")}{" "}
			<ExternalLink href="https://dashboard.ngrok.com/get-started/your-authtoken">
				{t("onboarding:remote.ngrokDashboard")}
			</ExternalLink>
		</>
	);
	const netbirdServeEnabled = nbStatus?.mode === "serve";
	const netbirdInstalled = nbStatus?.installed !== false;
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
					tab("ngrok", "ngrok", !ngLoading && ngrokEnabled),
					tab("netbird", "NetBird", !nbLoading && netbirdServeEnabled),
					tab("cloudflare", "Cloudflare", !cfLoading && cloudflareEnabled),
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
						{tailscaleInstalled ? null : (
							<ButtonLink href="https://tailscale.com/download" external className="self-start">
								{t("onboarding:remote.installTailscale")}
							</ButtonLink>
						)}
						{tailscaleInstalled && tsStatus?.tailscale_up === false ? (
							<Notice tone="warn">{t("onboarding:remote.startTailscale")}</Notice>
						) : null}
						{authReady || funnelBlocked ? null : (
							<Notice tone="warn">
								{tailscaleFunnelEnabled
									? t("onboarding:remote.visitorsSetupWarning")
									: t("onboarding:remote.funnelAuthWarning")}
							</Notice>
						)}
						<Button
							className="self-start"
							busy={configuringTailscale}
							disabledReason={funnelBlocked}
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
						enabled={ngrokEnabled}
						state={ngrokEnabled ? t("onboarding:remote.ngrokEnabled") : t("onboarding:remote.ngrokDisabled")}
						url={ngStatus?.public_url}
						error={ngError}
						warning={ngStatus?.passkey_warning}
					>
						<TextField
							id={NGROK_TOKEN_ID}
							type="password"
							mono
							label={t("onboarding:remote.authtoken")}
							placeholder={ngStatus?.authtoken_source ? undefined : t("onboarding:remote.pasteNgrokToken")}
							value={ngForm.authtoken}
							onInput={(authtoken) => {
								setNgForm({ ...ngForm, authtoken });
								setNgTokenError(null);
							}}
							error={
								ngTokenError ? (
									<>
										<span className="block">{ngTokenError}</span>
										{ngrokTokenSource}
									</>
								) : undefined
							}
							hint={
								<>
									{ngStatus?.authtoken_source ? (
										<span className="block">{t("onboarding:remote.keepToken")}</span>
									) : null}
									{ngrokTokenSource}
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
						<Button
							className="self-start"
							busy={ngSaving}
							disabledReason={blockedReason({ loading: ngLoading, known: ngStatus !== null, error: ngError })}
							onClick={toggleNgrok}
						>
							{ngSaving
								? t("onboarding:remote.applying")
								: ngrokEnabled
									? t("onboarding:remote.disableNgrok")
									: t("onboarding:remote.enableNgrok")}
						</Button>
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
						{netbirdInstalled ? null : (
							<ButtonLink href="https://docs.netbird.io/how-to/installation" external className="self-start">
								{t("onboarding:remote.installNetbird")}
							</ButtonLink>
						)}
						{nbStatus?.netbird_up === false ? (
							<Notice tone="warn">
								{t("onboarding:remote.netbirdConnectBefore")} <code className="font-code">netbird up</code>{" "}
								{t("onboarding:remote.netbirdConnectAfter")}
							</Notice>
						) : null}
						<Button
							className="self-start"
							busy={nbConfiguring}
							disabledReason={blockedReason({
								name: "NetBird",
								loading: nbLoading,
								known: nbStatus !== null,
								error: nbError,
								installed: netbirdInstalled,
								running: nbStatus?.netbird_up !== false,
							})}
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
						enabled={cloudflareEnabled}
						state={
							cloudflareEnabled ? t("onboarding:remote.cloudflareEnabled") : t("onboarding:remote.cloudflareDisabled")
						}
						url={cfStatus?.public_url}
						error={cfError}
						warning={cfStatus?.passkey_warning}
					>
						<TextField
							id={CLOUDFLARE_TOKEN_ID}
							type="password"
							mono
							label={t("onboarding:remote.tunnelToken")}
							placeholder={cfStatus?.token_source ? undefined : t("onboarding:remote.pasteCloudflareToken")}
							hint={cfStatus?.token_source ? t("onboarding:remote.keepToken") : undefined}
							value={cfForm.token}
							onInput={(token) => {
								setCfForm({ ...cfForm, token });
								setCfTokenError(null);
							}}
							error={cfTokenError ?? undefined}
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
						<Button
							className="self-start"
							busy={cfSaving}
							disabledReason={blockedReason({ loading: cfLoading, known: cfStatus !== null, error: cfError })}
							onClick={toggleCloudflareTunnel}
						>
							{cfSaving
								? t("onboarding:remote.applying")
								: cloudflareEnabled
									? t("onboarding:remote.disableCloudflare")
									: t("onboarding:remote.enableCloudflare")}
						</Button>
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
