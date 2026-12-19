// Reads and changes the four ways to reach Antre from outside, on their settings page and in the first setup.

import { useEffect, useState } from "preact/hooks";
import { t } from "../../../i18n";
import { type ApiRefusal, answerReason, fetchAnswer, reasonOf } from "../../../refusal";

type Answer = ApiRefusal;

async function post<Body extends Answer>(url: string, body: object): Promise<{ ok: boolean; data: Body }> {
	const response = await fetchAnswer(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const data = (await response.json().catch(() => ({}))) as Body;
	return { ok: response.ok && !data.error, data };
}

/** A build without the feature has no such route: it answers 404, or with the page of the app. */
async function readStatus<Status extends Answer>(url: string, notBuilt: string): Promise<Status> {
	const response = await fetchAnswer(url);
	const type = response.headers.get("content-type") || "";
	if (response.status === 404 || !type.includes("application/json")) throw new Error(notBuilt);
	const data = (await response.json()) as Status;
	if (data.error) throw new Error(answerReason(data));
	return data;
}

interface StatusReader<Status> {
	status: Status | null;
	/** Why the status could not be read. */
	loadError: string | null;
	loading: boolean;
	setStatus: (status: Status) => void;
	refresh: () => Promise<void>;
}

function useStatus<Status extends Answer>(
	url: string,
	notBuilt: string,
	onRead?: (status: Status) => void,
): StatusReader<Status> {
	const [status, setStatus] = useState<Status | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);

	async function refresh(): Promise<void> {
		setLoading(true);
		try {
			const data = await readStatus<Status>(url, notBuilt);
			setStatus(data);
			setLoadError(null);
			onRead?.(data);
		} catch (error) {
			setLoadError(reasonOf(error));
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void refresh();
	}, []);

	return { status, loadError, loading, setStatus, refresh };
}

export type RemoteMode = "off" | "serve" | "funnel";

interface MeshStatus extends Answer {
	installed?: boolean;
	version?: string;
	mode?: RemoteMode;
	url?: string;
}

export interface TailscaleStatus extends MeshStatus {
	tailnet?: string;
	login_name?: string;
	tailscale_ip?: string;
	tailscale_up?: boolean;
	hostname?: string;
	passkey_warning?: string;
}

export interface NetbirdStatus extends MeshStatus {
	netbird_up?: boolean;
	peer_ip?: string;
	dns_name?: string;
}

interface MeshTexts {
	notBuilt: string;
	failed: string;
}

export interface Mesh<Status extends MeshStatus> extends StatusReader<Status> {
	mode: RemoteMode;
	/** The mode being turned on. */
	configuring: RemoteMode | null;
	error: string | null;
	setMode: (mode: RemoteMode) => Promise<void>;
}

/** Tailscale or NetBird: a tool installed on this machine, whose mode applies at once. */
function useMesh<Status extends MeshStatus>(provider: "tailscale" | "netbird", texts: MeshTexts): Mesh<Status> {
	const reader = useStatus<Status>(`/api/${provider}/status`, texts.notBuilt);
	const [configuring, setConfiguring] = useState<RemoteMode | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function setMode(mode: RemoteMode): Promise<void> {
		setConfiguring(mode);
		setError(null);
		try {
			const { ok, data } = await post(`/api/${provider}/configure`, { mode });
			if (ok) await reader.refresh();
			else setError(answerReason(data, texts.failed));
		} catch (failure) {
			setError(reasonOf(failure));
		} finally {
			setConfiguring(null);
		}
	}

	return { ...reader, mode: reader.status?.mode || "off", configuring, error: error ?? reader.loadError, setMode };
}

export interface TunnelStatus extends Answer {
	enabled?: boolean;
	authtoken_source?: string;
	token_source?: string;
	domain?: string;
	hostname?: string;
	public_url?: string;
	passkey_warning?: string;
}

export interface TunnelForm {
	enabled: boolean;
	token: string;
	/** The stored token goes away at the next save. */
	clearToken: boolean;
	/** The reserved domain of ngrok, the host name of Cloudflare. */
	host: string;
}

interface TunnelApi {
	path: "ngrok" | "cloudflare-tunnel";
	tokenField: "authtoken" | "token";
	hostField: "domain" | "hostname";
	notBuilt: string;
	failed: string;
}

export interface Tunnel extends StatusReader<TunnelStatus> {
	form: TunnelForm;
	changeForm: (part: Partial<TunnelForm>) => void;
	saving: boolean;
	saveError: string | null;
	saved: string | null;
	save: (success: string) => Promise<void>;
	/** Applies at once, with the fields as they are typed. */
	toggle: () => Promise<void>;
}

const EMPTY_FORM: TunnelForm = { enabled: false, token: "", clearToken: false, host: "" };

/** ngrok or Cloudflare: a public address, from a token. */
function useTunnel({ path, tokenField, hostField, notBuilt, failed }: TunnelApi): Tunnel {
	const [form, setForm] = useState<TunnelForm>(EMPTY_FORM);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [saved, setSaved] = useState<string | null>(null);
	const reader = useStatus<TunnelStatus>(`/api/${path}/status`, notBuilt, fillForm);

	function fillForm(status: TunnelStatus): void {
		setForm({ ...EMPTY_FORM, enabled: Boolean(status.enabled), host: status[hostField] || "" });
	}

	function changeForm(part: Partial<TunnelForm>): void {
		setForm((current) => ({ ...current, ...part }));
	}

	async function persist(next: TunnelForm, success: string | null): Promise<void> {
		setSaving(true);
		setSaveError(null);
		setSaved(null);
		try {
			const { ok, data } = await post<Answer & { status?: TunnelStatus }>(`/api/${path}/config`, {
				enabled: next.enabled,
				[tokenField]: next.token,
				[`clear_${tokenField}`]: next.clearToken,
				[hostField]: next.host,
			});
			// Present too when the settings were saved but the tunnel did not start.
			if (data.status) {
				reader.setStatus(data.status);
				fillForm(data.status);
			} else if (ok) {
				await reader.refresh();
			}
			if (ok) setSaved(success);
			else setSaveError(answerReason(data, failed));
		} catch (error) {
			setSaveError(reasonOf(error));
		} finally {
			setSaving(false);
		}
	}

	return {
		...reader,
		form,
		changeForm,
		saving,
		saveError,
		saved,
		save: (success) => persist(form, success),
		toggle: () => persist({ ...form, enabled: !form.enabled }, null),
	};
}

/** `notBuilt` says that this version comes without the tool: how to compile it is for the settings, not for the first setup. */
export function useTailscale(notBuilt = t("settings:tailscale.featureNotEnabled")): Mesh<TailscaleStatus> {
	return useMesh("tailscale", {
		notBuilt,
		failed: t("onboarding:remote.tailscaleFailed"),
	});
}

export function useNetbird(notBuilt = t("settings:remote.netbirdNotEnabled")): Mesh<NetbirdStatus> {
	return useMesh("netbird", {
		notBuilt,
		failed: t("onboarding:remote.netbirdFailed"),
	});
}

export function useNgrok(notBuilt = t("settings:remote.ngrokNotEnabled")): Tunnel {
	return useTunnel({
		path: "ngrok",
		tokenField: "authtoken",
		hostField: "domain",
		notBuilt,
		failed: t("onboarding:remote.ngrokFailed"),
	});
}

export function useCloudflare(notBuilt = t("settings:remote.cfNotEnabled")): Tunnel {
	return useTunnel({
		path: "cloudflare-tunnel",
		tokenField: "token",
		hostField: "hostname",
		notBuilt,
		failed: t("onboarding:remote.cloudflareFailed"),
	});
}

/** An address that the services of the internet can call, or "". */
export function publicAddress(cloudflare: Tunnel, ngrok: Tunnel, tailscale: Mesh<TailscaleStatus>): string {
	const tunnel = (cloudflare.status?.enabled && cloudflare.status.public_url) || ngrok.status?.public_url;
	return (tunnel || (tailscale.mode === "funnel" && tailscale.status?.url) || "").trim();
}

/** False when nothing asks visitors who they are: they get the setup page. Null until it is known. */
export function useAuthReady(): boolean | null {
	const [ready, setReady] = useState<boolean | null>(null);
	useEffect(() => {
		fetch("/api/auth/status")
			.then((response) => (response.ok ? response.json() : null))
			.then((auth: { auth_disabled?: boolean; setup_complete?: boolean } | null) => {
				setReady(auth !== null && !auth.auth_disabled && auth.setup_complete === true);
			})
			.catch(() => setReady(false));
	}, []);
	return ready;
}
