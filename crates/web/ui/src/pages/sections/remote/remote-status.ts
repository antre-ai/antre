// Reads and changes the four ways to reach Antre from outside.

import { useEffect, useState } from "preact/hooks";
import { serverText } from "../../../server-text";

interface Answer {
	error?: string;
	code?: string;
}

/** Why a change was refused. Only a missing token has a text of its own: the tools know the rest better. */
function refusal({ code, error }: Answer, failed: string): string {
	return serverText(`settings:remote.refusals.${code}`, error) || failed;
}

async function post<Body extends Answer>(url: string, body: object): Promise<{ ok: boolean; data: Body }> {
	const response = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const data = (await response.json().catch(() => ({}))) as Body;
	return { ok: response.ok && !data.error, data };
}

/** A build without the feature has no such route: it answers 404, or with the page of the app. */
async function readStatus<Status extends Answer>(url: string, notBuilt: string): Promise<Status> {
	const response = await fetch(url);
	const type = response.headers.get("content-type") || "";
	if (response.status === 404 || !type.includes("application/json")) throw new Error(notBuilt);
	const data = (await response.json()) as Status;
	if (data.error) throw new Error(data.error);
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
			setLoadError((error as Error).message);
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
export function useMesh<Status extends MeshStatus>(provider: "tailscale" | "netbird", texts: MeshTexts): Mesh<Status> {
	const reader = useStatus<Status>(`/api/${provider}/status`, texts.notBuilt);
	const [configuring, setConfiguring] = useState<RemoteMode | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function setMode(mode: RemoteMode): Promise<void> {
		setConfiguring(mode);
		setError(null);
		try {
			const { ok, data } = await post(`/api/${provider}/configure`, { mode });
			if (ok) await reader.refresh();
			else setError(refusal(data, texts.failed));
		} catch (failure) {
			setError((failure as Error).message);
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
export function useTunnel({ path, tokenField, hostField, notBuilt, failed }: TunnelApi): Tunnel {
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
			else setSaveError(refusal(data, failed));
		} catch (error) {
			setSaveError((error as Error).message);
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
