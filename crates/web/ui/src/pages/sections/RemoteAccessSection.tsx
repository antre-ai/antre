// ── Remote access section ────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { TabBar } from "../../components/forms/Tabs";
import { RichText } from "../../components/RichText";
import { confirmAction } from "../../confirm";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { settingsPath } from "../../routes";
import { targetValue } from "../../typed-events";
import { rerender } from "./_shared";

export function renderLinkedText(text: string): (string | VNode)[] {
	return String(text || "")
		.split(/(https?:\/\/[^\s]+)/g)
		.filter(Boolean)
		.map((part, index) =>
			/^https?:\/\//.test(part) ? (
				<a key={index} href={part} target="_blank" rel="noopener" className="underline break-all">
					{part}
				</a>
			) : (
				part
			),
		);
}

/** Clone a hidden element from index.html by ID. */
export function cloneHidden(id: string): HTMLElement | null {
	const el = document.getElementById(id);
	if (!el) return null;
	const clone = el.cloneNode(true) as HTMLElement;
	clone.removeAttribute("id");
	clone.style.display = "";
	return clone;
}

interface TailscaleStatus {
	installed?: boolean;
	version?: string;
	tailnet?: string;
	login_name?: string;
	tailscale_ip?: string;
	tailscale_up?: boolean;
	mode?: string;
	hostname?: string;
	url?: string;
	passkey_warning?: string;
}

interface NgrokStatus {
	enabled?: boolean;
	authtoken_source?: string;
	domain?: string;
	public_url?: string;
	passkey_warning?: string;
	error?: string;
}

interface NgrokForm {
	enabled: boolean;
	authtoken: string;
	clearAuthtoken: boolean;
	domain: string;
}

interface NetbirdStatus {
	installed?: boolean;
	netbird_up?: boolean;
	version?: string;
	peer_ip?: string;
	dns_name?: string;
	mode?: string;
	url?: string;
	error?: string;
}

interface CloudflareTunnelStatus {
	enabled?: boolean;
	token_source?: string;
	hostname?: string;
	public_url?: string;
	passkey_warning?: string;
	error?: string;
}

interface CloudflareTunnelForm {
	enabled: boolean;
	token: string;
	clearToken: boolean;
	hostname: string;
}

export function RemoteAccessSection(): VNode {
	const [tsStatus, setTsStatus] = useState<TailscaleStatus | null>(null);
	const [tsError, setTsError] = useState<string | null>(null);
	const [tsWarning, setTsWarning] = useState<string | null>(null);
	const [tsLoading, setTsLoading] = useState(true);
	const [configuring, setConfiguring] = useState(false);
	const [configuringMode, setConfiguringMode] = useState<string | null>(null);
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
		clearAuthtoken: false,
		domain: "",
	});
	const [cfForm, setCfForm] = useState<CloudflareTunnelForm>({
		enabled: false,
		token: "",
		clearToken: false,
		hostname: "",
	});
	const [authReady, setAuthReady] = useState(false);

	function fetchTsStatus(): void {
		setTsLoading(true);
		rerender();
		fetch("/api/tailscale/status")
			.then((r) => {
				const ct = r.headers.get("content-type") || "";
				if (r.status === 404 || !ct.includes("application/json")) {
					setTsError(t("settings:tailscale.featureNotEnabled"));
					setTsLoading(false);
					rerender();
					return null;
				}
				return r.json();
			})
			.then((data: TailscaleStatus | null) => {
				if (!data) return;
				if ((data as { error?: string }).error) {
					setTsError((data as { error?: string }).error || null);
				} else {
					setTsStatus(data);
					setTsError(null);
					setTsWarning(data.passkey_warning || null);
				}
				setTsLoading(false);
				rerender();
			})
			.catch((e: Error) => {
				setTsError(e.message);
				setTsLoading(false);
				rerender();
			});
	}

	function fetchNgrokStatus(): void {
		setNgLoading(true);
		rerender();
		fetch("/api/ngrok/status")
			.then((r) => {
				const ct = r.headers.get("content-type") || "";
				if (r.status === 404 || !ct.includes("application/json")) {
					setNgError("ngrok feature is not enabled. Rebuild with --features ngrok.");
					setNgStatus(null);
					setNgLoading(false);
					rerender();
					return null;
				}
				return r.json();
			})
			.then((data: NgrokStatus | null) => {
				if (!data) return;
				setNgStatus(data);
				setNgError(data.error || null);
				setNgLoading(false);
				setNgForm({
					enabled: Boolean(data.enabled),
					authtoken: "",
					clearAuthtoken: false,
					domain: data.domain || "",
				});
				rerender();
			})
			.catch((e: Error) => {
				setNgError(e.message);
				setNgLoading(false);
				rerender();
			});
	}

	function fetchNetbirdStatus(): void {
		setNbLoading(true);
		rerender();
		fetch("/api/netbird/status")
			.then((r) => {
				const ct = r.headers.get("content-type") || "";
				if (r.status === 404 || !ct.includes("application/json")) {
					setNbError("NetBird feature is not enabled. Rebuild with --features netbird.");
					setNbLoading(false);
					rerender();
					return null;
				}
				return r.json();
			})
			.then((data: NetbirdStatus | null) => {
				if (!data) return;
				setNbStatus(data);
				setNbError(data.error || null);
				setNbLoading(false);
				rerender();
			})
			.catch((e: Error) => {
				setNbError(e.message);
				setNbLoading(false);
				rerender();
			});
	}

	function fetchCloudflareTunnelStatus(): void {
		setCfLoading(true);
		rerender();
		fetch("/api/cloudflare-tunnel/status")
			.then((r) => {
				const ct = r.headers.get("content-type") || "";
				if (r.status === 404 || !ct.includes("application/json")) {
					setCfError(t("settings:remote.cfNotEnabled"));
					setCfStatus(null);
					setCfLoading(false);
					rerender();
					return null;
				}
				return r.json();
			})
			.then((data: CloudflareTunnelStatus | null) => {
				if (!data) return;
				setCfStatus(data);
				setCfError(data.error || null);
				setCfLoading(false);
				setCfForm({
					enabled: Boolean(data.enabled),
					token: "",
					clearToken: false,
					hostname: data.hostname || "",
				});
				rerender();
			})
			.catch((e: Error) => {
				setCfError(e.message);
				setCfLoading(false);
				rerender();
			});
	}

	function setMode(mode: string): void {
		setConfiguring(true);
		setTsError(null);
		setTsWarning(null);
		setConfiguringMode(mode);
		rerender();
		fetch("/api/tailscale/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode }),
		})
			.then((r) => r.json())
			.then((data: { error?: string; passkey_warning?: string }) => {
				if (data.error) {
					setTsError(data.error);
				} else {
					setTsWarning(data.passkey_warning || null);
					fetchTsStatus();
				}
				setConfiguring(false);
				setConfiguringMode(null);
				rerender();
			})
			.catch((e: Error) => {
				setTsError(e.message);
				setConfiguring(false);
				setConfiguringMode(null);
				rerender();
			});
	}

	function persistNgrokConfig(nextForm: NgrokForm, successMessage: string): void {
		setNgSaving(true);
		setNgError(null);
		setNgMsg(null);
		rerender();

		fetch("/api/ngrok/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled: nextForm.enabled,
				authtoken: nextForm.authtoken,
				clear_authtoken: nextForm.clearAuthtoken,
				domain: nextForm.domain,
			}),
		})
			.then((r) =>
				r
					.json()
					.catch(() => ({}))
					.then((data: { error?: string; status?: NgrokStatus }) => ({ ok: r.ok, data })),
			)
			.then(({ ok, data }: { ok: boolean; data: { error?: string; status?: NgrokStatus } }) => {
				setNgSaving(false);
				if (!ok || data.error) {
					setNgError(data.error || null);
				} else {
					setNgMsg(successMessage);
					if (data.status) {
						setNgStatus(data.status);
						setNgForm({
							enabled: Boolean(data.status.enabled),
							authtoken: "",
							clearAuthtoken: false,
							domain: data.status.domain || "",
						});
					} else {
						fetchNgrokStatus();
					}
				}
				rerender();
			})
			.catch((e: Error) => {
				setNgSaving(false);
				setNgError(e.message);
				rerender();
			});
	}

	function saveNgrokConfig(e: Event): void {
		e.preventDefault();
		persistNgrokConfig(ngForm, "ngrok settings applied.");
	}

	function toggleNgrokEnabled(): void {
		const nextForm = {
			...ngForm,
			enabled: !ngForm.enabled,
		};
		setNgForm(nextForm);
		persistNgrokConfig(nextForm, `ngrok ${nextForm.enabled ? "enabled" : "disabled"}.`);
	}

	async function toggleNgrokTokenDeletion(): Promise<void> {
		if (ngForm.clearAuthtoken) {
			setNgForm({
				...ngForm,
				clearAuthtoken: false,
			});
			return;
		}

		const yes = await confirmAction({
			title: t("settings:remote.deleteNgrokConfirm"),
			confirmLabel: t("settings:remote.deleteCurrentToken"),
			tone: "danger",
		});
		if (!yes) return;

		setNgForm((form) => ({ ...form, authtoken: "", clearAuthtoken: true }));
	}

	function setNetbirdMode(mode: string): void {
		setNbConfiguring(true);
		setNbError(null);
		rerender();
		fetch("/api/netbird/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode }),
		})
			.then((r) => r.json().then((data: { error?: string }) => ({ ok: r.ok, data })))
			.then(({ ok, data }: { ok: boolean; data: { error?: string } }) => {
				setNbConfiguring(false);
				if (!ok || data.error) {
					setNbError(data.error || null);
				} else {
					fetchNetbirdStatus();
				}
				rerender();
			})
			.catch((e: Error) => {
				setNbConfiguring(false);
				setNbError(e.message);
				rerender();
			});
	}

	function persistCloudflareTunnelConfig(nextForm: CloudflareTunnelForm, successMessage: string): void {
		setCfSaving(true);
		setCfError(null);
		setCfMsg(null);
		rerender();
		fetch("/api/cloudflare-tunnel/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				enabled: nextForm.enabled,
				token: nextForm.token,
				clear_token: nextForm.clearToken,
				hostname: nextForm.hostname,
			}),
		})
			.then((r) =>
				r
					.json()
					.catch(() => ({}))
					.then((data: { error?: string; status?: CloudflareTunnelStatus }) => ({ ok: r.ok, data })),
			)
			.then(({ ok, data }: { ok: boolean; data: { error?: string; status?: CloudflareTunnelStatus } }) => {
				setCfSaving(false);
				if (!ok || data.error) {
					setCfError(data.error || null);
					fetchCloudflareTunnelStatus();
				} else {
					setCfMsg(successMessage);
					if (data.status) {
						setCfStatus(data.status);
						setCfForm({
							enabled: Boolean(data.status.enabled),
							token: "",
							clearToken: false,
							hostname: data.status.hostname || "",
						});
					} else {
						fetchCloudflareTunnelStatus();
					}
				}
				rerender();
			})
			.catch((e: Error) => {
				setCfSaving(false);
				setCfError(e.message);
				fetchCloudflareTunnelStatus();
				rerender();
			});
	}

	function saveCloudflareTunnelConfig(e: Event): void {
		e.preventDefault();
		persistCloudflareTunnelConfig(cfForm, t("settings:remote.cfApplied"));
	}

	function toggleCloudflareTunnelEnabled(): void {
		const nextForm = { ...cfForm, enabled: !cfForm.enabled };
		setCfForm(nextForm);
		persistCloudflareTunnelConfig(
			nextForm,
			nextForm.enabled ? t("onboarding:remote.cloudflareEnabled") : t("onboarding:remote.cloudflareDisabled"),
		);
	}

	useEffect(() => {
		fetchTsStatus();
		fetchNgrokStatus();
		fetchNetbirdStatus();
		fetchCloudflareTunnelStatus();
		fetch("/api/auth/status")
			.then((r) => (r.ok ? r.json() : null))
			.then((d: { auth_disabled?: boolean; has_password?: boolean } | null) => {
				if (!d) return;
				const ready = d.auth_disabled ? false : d.has_password === true;
				setAuthReady(ready);
				rerender();
			})
			.catch(() => {
				/* ignore auth status fetch errors */
			});
	}, []);

	function renderTailscaleModeButton(mode: string, currentMode: string): VNode {
		const active = currentMode === mode && !configuring;
		const classes = active
			? "ts-mode-active"
			: "text-[var(--muted)] border-[var(--border)] bg-transparent hover:text-[var(--text)] hover:border-[var(--border-strong)]";
		return (
			<button
				type="button"
				className={`text-xs border px-3 py-1.5 rounded-md cursor-pointer transition-colors font-medium ${classes}${
					configuringMode === mode ? " ts-mode-configuring" : ""
				}`}
				disabled={configuring}
				onClick={() => setMode(mode)}
			>
				{configuringMode === mode ? <span className="ts-spinner" /> : null}
				{mode}
			</button>
		);
	}

	function renderTailscaleCard(): VNode {
		const currentMode = tsStatus?.mode || "off";
		const tsVaultBlocked = tsError === "vault is sealed";
		return (
			<section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h3 className="text-base font-medium text-[var(--text-strong)]">{t("settings:tailscale.title")}</h3>
					<p className="text-xs text-[var(--muted)] leading-relaxed">{t("settings:tailscale.description")}</p>
				</div>

				{tsLoading ? (
					<div className="text-xs text-[var(--muted)]">{t("settings:tailscale.loadingSlowHint")}</div>
				) : null}
				{tsStatus?.installed ? (
					<div className="info-bar">
						<span className="info-field">
							<span className="status-dot connected" />
							<span className="info-label">{t("settings:remote.installed")}</span>
							{tsStatus.version ? <span className="info-version">v{tsStatus.version.split("-")[0]}</span> : null}
						</span>
						{tsStatus.tailnet ? (
							<span className="info-field">
								<span className="info-label">{t("settings:remote.tailnet")}</span>
								<span className="info-value-strong">{tsStatus.tailnet}</span>
							</span>
						) : null}
						{tsStatus.login_name ? (
							<span className="info-field">
								<span className="info-label">{t("settings:remote.account")}</span>
								<span className="info-value">{tsStatus.login_name}</span>
							</span>
						) : null}
						{tsStatus.tailscale_ip ? (
							<span className="info-field">
								<span className="info-label">{t("settings:remote.ip")}</span>
								<span className="info-value-mono">{tsStatus.tailscale_ip}</span>
							</span>
						) : null}
					</div>
				) : null}
				{tsError ? (
					<div className="settings-alert-error whitespace-pre-line max-w-form">
						<span className="icon icon-lg icon-warn-triangle shrink-0 mt-0.5" />
						<span>{renderLinkedText(tsError)}</span>
					</div>
				) : null}
				{tsVaultBlocked ? (
					<button type="button" className="provider-btn self-start" onClick={() => navigate(settingsPath("vault"))}>
						{t("settings:remote.unlockVault")}
					</button>
				) : null}
				{tsWarning ? <div className="alert-warning-text max-w-form">{tsWarning}</div> : null}

				{tsStatus?.installed === false ? (
					<div
						className="info-bar"
						style={{ justifyContent: "center", flexDirection: "column", gap: "12px", textAlign: "center" }}
					>
						<p className="text-sm text-[var(--text)]">
							<RichText text={t("settings:remote.cliMissing", { cli: "tailscale" })} />
						</p>
						<div className="flex items-center justify-center gap-2 flex-wrap">
							<a
								href="https://tailscale.com/download"
								target="_blank"
								rel="noopener"
								className="provider-btn"
								style={{ display: "inline-block", textDecoration: "none" }}
							>
								{t("onboarding:remote.installTailscale")}
							</a>
							<button type="button" className="provider-btn provider-btn-secondary" onClick={fetchTsStatus}>
								{t("settings:remote.recheck")}
							</button>
						</div>
					</div>
				) : null}

				{!tsLoading && tsStatus?.installed !== false ? (
					<div className="flex flex-col gap-4">
						{tsStatus?.tailscale_up === false ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								<RichText text={t("settings:remote.tailscaleDown")} />
							</div>
						) : null}

						<div className="max-w-form flex flex-col gap-2">
							<h4 className="text-sm font-medium text-[var(--text-strong)]">{t("settings:remote.mode")}</h4>
							<div className="flex gap-2 flex-wrap">
								{(["off", "serve", "funnel"] as const).map((mode) => renderTailscaleModeButton(mode, currentMode))}
							</div>
							{configuring ? (
								<div className="text-xs text-[var(--muted)]">
									{t("settings:tailscale.configuringMode", { mode: configuringMode })}
								</div>
							) : null}
						</div>

						<div className="alert-warning-text max-w-form">
							<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
							{t("settings:remote.funnelRisk")}
						</div>
						{authReady ? null : (
							<div className="flex flex-col gap-2 max-w-form">
								<div className="alert-warning-text">
									<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
									{t("onboarding:remote.funnelAuthWarning")}
								</div>
								<button
									type="button"
									className="provider-btn self-start"
									onClick={() => navigate(settingsPath("security"))}
								>
									{t("common:banners.setupAuthentication")}
								</button>
							</div>
						)}

						{tsStatus?.hostname ? (
							<div className="max-w-form">
								<h4 className="text-sm font-medium text-[var(--text-strong)] mb-1">{t("settings:remote.hostname")}</h4>
								{tsStatus.url && currentMode !== "off" ? (
									<a
										href={tsStatus.url}
										target="_blank"
										rel="noopener"
										className="font-mono text-sm text-[var(--accent)] no-underline"
									>
										{tsStatus.hostname}
									</a>
								) : (
									<div className="font-mono text-sm">{tsStatus.hostname}</div>
								)}
							</div>
						) : null}
						{tsStatus?.url && currentMode !== "off" ? (
							<div className="max-w-form">
								<h4 className="text-sm font-medium text-[var(--text-strong)] mb-1">{t("settings:remote.url")}</h4>
								<a
									href={tsStatus.url}
									target="_blank"
									rel="noopener"
									className="font-mono text-sm text-[var(--accent)] no-underline break-all"
								>
									{tsStatus.url}
								</a>
							</div>
						) : null}
						{currentMode === "funnel" ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								{t("settings:remote.funnelExposed")}
							</div>
						) : null}
					</div>
				) : null}
			</section>
		);
	}

	function renderNgrokCard(): VNode {
		const authSourceLabel =
			ngStatus?.authtoken_source === "config"
				? t("settings:remote.storedInConfig")
				: ngStatus?.authtoken_source === "env"
					? t("settings:remote.ngrokFromEnv")
					: t("settings:remote.noAuthtoken");
		const ngVaultBlocked = ngError === "vault is sealed";

		return (
			<section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h3 className="text-base font-medium text-[var(--text-strong)]">ngrok</h3>
					<p className="text-xs text-[var(--muted)] leading-relaxed">{t("settings:remote.ngrokIntro")}</p>
				</div>

				{ngLoading ? (
					<div className="text-xs text-[var(--muted)]">{t("settings:tailscale.loadingSlowHint")}</div>
				) : null}
				{ngError ? (
					<div className="settings-alert-error whitespace-pre-line max-w-form">
						<span className="icon icon-lg icon-warn-triangle shrink-0 mt-0.5" />
						<span>{renderLinkedText(ngError)}</span>
					</div>
				) : null}
				{ngVaultBlocked ? (
					<button type="button" className="provider-btn self-start" onClick={() => navigate(settingsPath("vault"))}>
						{t("settings:remote.unlockVault")}
					</button>
				) : null}

				{ngLoading || ngError ? null : (
					<form className="flex flex-col gap-4" onSubmit={saveNgrokConfig}>
						<div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 flex items-center justify-between gap-3">
							<div>
								<div className="text-sm font-medium text-[var(--text-strong)]">
									{ngForm.enabled ? t("onboarding:remote.ngrokEnabled") : t("onboarding:remote.ngrokDisabled")}
								</div>
								<div className="text-xs text-[var(--muted)]">{t("settings:remote.ngrokUse")}</div>
							</div>
							<button type="button" className="provider-btn" disabled={ngSaving} onClick={toggleNgrokEnabled}>
								{ngSaving
									? t("common:actions.saving")
									: ngForm.enabled
										? t("onboarding:remote.disableNgrok")
										: t("onboarding:remote.enableNgrok")}
							</button>
						</div>

						<div className="flex flex-col gap-1">
							<label className="text-sm font-medium text-[var(--text-strong)]" htmlFor="ngrok-authtoken">
								{t("onboarding:remote.authtoken")}
							</label>
							<input
								id="ngrok-authtoken"
								type="password"
								className="w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
								placeholder={
									ngStatus?.authtoken_source ? t("onboarding:remote.keepToken") : t("onboarding:remote.pasteNgrokToken")
								}
								value={ngForm.authtoken}
								onInput={(e: Event) => setNgForm({ ...ngForm, authtoken: targetValue(e) })}
							/>
							<div className="text-xs text-[var(--muted)]">{authSourceLabel}</div>
							<div className="text-xs text-[var(--muted)]">
								{t("onboarding:remote.authtokenFrom")}{" "}
								<a
									href="https://dashboard.ngrok.com/get-started/your-authtoken"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] no-underline hover:underline"
								>
									{t("onboarding:remote.ngrokDashboard")}
								</a>
								.
							</div>
							{ngStatus?.authtoken_source === "config" ? (
								<div className="flex flex-col gap-1">
									<button
										type="button"
										className="text-xs text-[var(--accent)] self-start bg-transparent border-0 p-0 cursor-pointer hover:underline"
										onClick={() => void toggleNgrokTokenDeletion()}
									>
										{ngForm.clearAuthtoken
											? t("settings:remote.keepCurrentToken")
											: t("settings:remote.deleteCurrentToken")}
									</button>
									{ngForm.clearAuthtoken ? (
										<div className="text-xs text-[var(--muted)]">{t("settings:remote.tokenWillBeDeleted")}</div>
									) : null}
								</div>
							) : null}
						</div>

						<div className="flex flex-col gap-1">
							<label className="text-sm font-medium text-[var(--text-strong)]" htmlFor="ngrok-domain">
								{t("settings:remote.reservedDomain")}
							</label>
							<input
								id="ngrok-domain"
								type="text"
								className="w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
								placeholder="team-gateway.ngrok.app"
								value={ngForm.domain}
								onInput={(e: Event) => setNgForm({ ...ngForm, domain: targetValue(e) })}
							/>
							<div className="text-xs text-[var(--muted)]">{t("settings:remote.reservedDomainHint")}</div>
						</div>

						{ngStatus?.public_url ? (
							<div className="flex flex-col gap-1">
								<h4 className="text-sm font-medium text-[var(--text-strong)]">{t("onboarding:remote.activeUrl")}</h4>
								<a
									href={ngStatus.public_url}
									target="_blank"
									rel="noopener"
									className="font-mono text-sm text-[var(--accent)] no-underline break-all"
								>
									{ngStatus.public_url}
								</a>
							</div>
						) : null}
						{ngStatus?.passkey_warning ? (
							<div className="alert-warning-text max-w-form">{ngStatus.passkey_warning}</div>
						) : null}
						{ngForm.enabled && !authReady ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								{t("settings:remote.ngrokAuthWarning")}
							</div>
						) : null}
						{ngMsg ? <div className="text-xs text-[var(--ok)]">{ngMsg}</div> : null}

						<div className="flex flex-wrap gap-2">
							<button type="submit" className="provider-btn" disabled={ngSaving}>
								{ngSaving ? t("common:actions.saving") : t("settings:remote.saveNgrok")}
							</button>
						</div>
					</form>
				)}
			</section>
		);
	}

	function renderNetbirdCard(): VNode {
		const currentMode = nbStatus?.mode || "off";
		return (
			<section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h3 className="text-base font-medium text-[var(--text-strong)]">NetBird</h3>
					<p className="text-xs text-[var(--muted)] leading-relaxed">{t("settings:remote.netbirdIntro")}</p>
				</div>
				{nbLoading ? <div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div> : null}
				{nbError ? (
					<div className="settings-alert-error whitespace-pre-line max-w-form">
						<span className="icon icon-lg icon-warn-triangle shrink-0 mt-0.5" />
						<span>{renderLinkedText(nbError)}</span>
					</div>
				) : null}
				{nbStatus?.installed === false ? (
					<div className="info-bar flex-col gap-3 text-center">
						<p className="text-sm text-[var(--text)]">
							<RichText text={t("settings:remote.cliMissing", { cli: "netbird" })} />
						</p>
						<div className="flex items-center justify-center gap-2 flex-wrap">
							<a
								href="https://docs.netbird.io/how-to/installation"
								target="_blank"
								rel="noopener"
								className="provider-btn no-underline"
							>
								{t("onboarding:remote.installNetbird")}
							</a>
							<button type="button" className="provider-btn provider-btn-secondary" onClick={fetchNetbirdStatus}>
								{t("settings:remote.recheck")}
							</button>
						</div>
					</div>
				) : null}
				{!nbLoading && nbStatus?.installed !== false ? (
					<div className="flex flex-col gap-4">
						{nbStatus?.netbird_up === false ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								<RichText text={t("settings:remote.netbirdDown")} />
							</div>
						) : null}
						<div className="max-w-form flex flex-col gap-2">
							<h4 className="text-sm font-medium text-[var(--text-strong)]">{t("settings:remote.mode")}</h4>
							<div className="flex gap-2 flex-wrap">
								{(["off", "serve"] as const).map((mode) => (
									<button
										type="button"
										className={`text-xs border px-3 py-1.5 rounded-md cursor-pointer transition-colors font-medium ${
											currentMode === mode && !nbConfiguring
												? "ts-mode-active"
												: "text-[var(--muted)] border-[var(--border)] bg-transparent hover:text-[var(--text)] hover:border-[var(--border-strong)]"
										}`}
										disabled={nbConfiguring}
										onClick={() => setNetbirdMode(mode)}
									>
										{mode}
									</button>
								))}
							</div>
						</div>
						{nbStatus?.peer_ip ? (
							<div className="font-mono text-sm">{t("settings:remote.peerIp", { ip: nbStatus.peer_ip })}</div>
						) : null}
						{nbStatus?.dns_name ? (
							<div className="font-mono text-sm">{t("settings:remote.dns", { name: nbStatus.dns_name })}</div>
						) : null}
						{nbStatus?.url ? (
							<a
								href={nbStatus.url}
								target="_blank"
								rel="noopener"
								className="font-mono text-sm text-[var(--accent)] no-underline break-all"
							>
								{nbStatus.url}
							</a>
						) : null}
						{currentMode === "serve" && !authReady ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								{t("settings:remote.netbirdAuthWarning")}
							</div>
						) : null}
					</div>
				) : null}
			</section>
		);
	}

	function renderCloudflareTunnelCard(): VNode {
		const tokenSourceLabel =
			cfStatus?.token_source === "config"
				? t("settings:remote.storedInConfig")
				: cfStatus?.token_source === "env"
					? t("settings:remote.cloudflareFromEnv")
					: t("settings:remote.noToken");
		return (
			<section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h3 className="text-base font-medium text-[var(--text-strong)]">Cloudflare Tunnel</h3>
					<p className="text-xs text-[var(--muted)] leading-relaxed">
						<RichText text={t("settings:remote.cloudflareIntro")} />
					</p>
				</div>
				{cfLoading ? <div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div> : null}
				{cfError ? (
					<div className="settings-alert-error whitespace-pre-line max-w-form">
						<span className="icon icon-lg icon-warn-triangle shrink-0 mt-0.5" />
						<span>{renderLinkedText(cfError)}</span>
					</div>
				) : null}
				{cfLoading || cfError ? null : (
					<form className="flex flex-col gap-4" onSubmit={saveCloudflareTunnelConfig}>
						<div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 flex items-center justify-between gap-3">
							<div>
								<div className="text-sm font-medium text-[var(--text-strong)]">
									{cfForm.enabled
										? t("onboarding:remote.cloudflareEnabled")
										: t("onboarding:remote.cloudflareDisabled")}
								</div>
								<div className="text-xs text-[var(--muted)]">{t("settings:remote.cloudflareUse")}</div>
							</div>
							<button
								type="button"
								className="provider-btn"
								disabled={cfSaving}
								onClick={toggleCloudflareTunnelEnabled}
							>
								{cfSaving
									? t("common:actions.saving")
									: cfForm.enabled
										? t("onboarding:remote.disableCloudflare")
										: t("onboarding:remote.enableCloudflare")}
							</button>
						</div>
						<div className="flex flex-col gap-1">
							<label className="text-sm font-medium text-[var(--text-strong)]" htmlFor="cloudflare-token">
								{t("onboarding:remote.tunnelToken")}
							</label>
							<input
								id="cloudflare-token"
								type="password"
								className="w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
								placeholder={
									cfStatus?.token_source
										? t("onboarding:remote.keepToken")
										: t("onboarding:remote.pasteCloudflareToken")
								}
								value={cfForm.token}
								onInput={(e: Event) => setCfForm({ ...cfForm, token: targetValue(e) })}
							/>
							<div className="text-xs text-[var(--muted)]">{tokenSourceLabel}</div>
						</div>
						<div className="flex flex-col gap-1">
							<label className="text-sm font-medium text-[var(--text-strong)]" htmlFor="cloudflare-hostname">
								{t("settings:remote.hostname")}
							</label>
							<input
								id="cloudflare-hostname"
								type="text"
								className="w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
								placeholder="antre.example.com"
								value={cfForm.hostname}
								onInput={(e: Event) => setCfForm({ ...cfForm, hostname: targetValue(e) })}
							/>
							<div className="text-xs text-[var(--muted)]">{t("settings:remote.hostnameHint")}</div>
						</div>
						{cfStatus?.public_url ? (
							<a
								href={cfStatus.public_url}
								target="_blank"
								rel="noopener"
								className="font-mono text-sm text-[var(--accent)] no-underline break-all"
							>
								{cfStatus.public_url}
							</a>
						) : null}
						{cfStatus?.passkey_warning ? (
							<div className="alert-warning-text max-w-form">{cfStatus.passkey_warning}</div>
						) : null}
						{cfForm.enabled && !authReady ? (
							<div className="alert-warning-text max-w-form">
								<span className="alert-label-warn">{t("onboarding:remote.warning")}</span>{" "}
								{t("settings:remote.cloudflareAuthWarning")}
							</div>
						) : null}
						{cfMsg ? <div className="text-xs text-[var(--ok)]">{cfMsg}</div> : null}
						<button type="submit" className="provider-btn self-start" disabled={cfSaving}>
							{cfSaving ? t("common:actions.saving") : t("settings:remote.saveCloudflare")}
						</button>
					</form>
				)}
			</section>
		);
	}

	const [activeTab, setActiveTab] = useState("tailscale");

	const tsBadge = tsLoading ? undefined : tsStatus?.mode && tsStatus.mode !== "off" ? tsStatus.mode : undefined;
	const nbBadge = nbLoading ? undefined : nbStatus?.mode && nbStatus.mode !== "off" ? nbStatus.mode : undefined;
	const ngBadge = ngLoading ? undefined : ngStatus?.enabled ? "on" : undefined;
	const cfBadge = cfLoading ? undefined : cfStatus?.enabled ? "on" : undefined;

	const tabs = [
		{ id: "tailscale", label: t("settings:tailscale.title"), badge: tsBadge },
		{ id: "netbird", label: "NetBird", badge: nbBadge },
		{ id: "ngrok", label: "ngrok", badge: ngBadge },
		{ id: "cloudflare", label: "Cloudflare", badge: cfBadge },
	];

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("onboarding:remote.title")}</h2>
			<p className="text-xs text-[var(--muted)] leading-relaxed max-w-[60rem]" style={{ margin: 0 }}>
				{t("settings:remote.intro")}
			</p>
			<TabBar tabs={tabs} active={activeTab} onChange={setActiveTab} />
			{activeTab === "tailscale" && renderTailscaleCard()}
			{activeTab === "netbird" && renderNetbirdCard()}
			{activeTab === "ngrok" && renderNgrokCard()}
			{activeTab === "cloudflare" && renderCloudflareTunnelCard()}
		</div>
	);
}
