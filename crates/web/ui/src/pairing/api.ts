// ── Device pairing API (/api/auth/pairing, /api/auth/devices) ──

import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n";

export type DeviceKind = "desktop" | "mobile" | "browser";

export interface DeviceView {
	name: string;
	kind: DeviceKind;
}

export interface PairingCode {
	code: string;
	expires_in: number;
	link?: string;
	qr_svg?: string;
}

export interface PairingOffer extends PairingCode {
	id: string;
}

export interface PairingRequest extends PairingCode {
	poll_token: string;
}

export type OfferStatus =
	| { status: "pending"; expires_in: number }
	| { status: "used"; device: DeviceView }
	| { status: "gone" };

export type PollStatus =
	| { status: "pending"; expires_in: number }
	| { status: "approved"; redeem_path: string; expires_in: number }
	| { status: "denied" }
	| { status: "gone" };

export interface RequestDetails {
	device: DeviceView;
	address: string;
	age_seconds: number;
	expires_in: number;
}

export interface DeviceSession {
	id: string;
	device_name: string | null;
	device_kind: DeviceKind | null;
	created_at: string;
	last_seen_at: string | null;
	expires_at: string;
	current: boolean;
}

/** An API failure, with the server's error code when it sent one. */
export class PairingError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code?: string,
	) {
		super(message);
	}
}

/** Why pairing failed, in the user's language when the server's answer is a known one. */
export function pairingFailureText(failure: unknown): string {
	if (failure instanceof PairingError) {
		if (failure.status === 429) return t("login:pairing.tooManyAttempts");
		if (failure.code === "PAIRING_UNAVAILABLE") return t("login:pairing.unavailable");
	}
	return failure instanceof Error ? failure.message : String(failure);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		headers: init?.body ? { "Content-Type": "application/json" } : undefined,
	});
	if (!response.ok) {
		let message = response.statusText;
		let code: string | undefined;
		try {
			const body = (await response.json()) as { error?: string; code?: string };
			message = body.error || message;
			code = body.code;
		} catch {
			// Not JSON: keep the status text.
		}
		throw new PairingError(message, response.status, code);
	}
	if (response.status === 204) return undefined as T;
	return (await response.json()) as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
	return call<T>(path, { method: "POST", body: JSON.stringify(body) });
}

/** The origin this page was served from, so QR links work behind proxies. */
function baseUrl(): string {
	return window.location.origin;
}

export const pairingApi = {
	createOffer: () => post<PairingOffer>("/api/auth/pairing/offers", { base_url: baseUrl() }),
	offerStatus: (id: string) => call<OfferStatus>(`/api/auth/pairing/offers/${encodeURIComponent(id)}`),
	cancelOffer: (id: string) =>
		call<void>(`/api/auth/pairing/offers/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined),
	redeemOffer: (code: string, device: DeviceView) =>
		post<{ redeem_path: string }>("/api/auth/pairing/redeem", {
			code,
			device_name: device.name,
			device_kind: device.kind,
		}),
	createRequest: (device: DeviceView) =>
		post<PairingRequest>("/api/auth/pairing/requests", {
			device_name: device.name,
			device_kind: device.kind,
			base_url: baseUrl(),
		}),
	pollRequest: (pollToken: string) => post<PollStatus>("/api/auth/pairing/requests/poll", { poll_token: pollToken }),
	inspectRequest: (code: string) => post<RequestDetails>("/api/auth/pairing/requests/inspect", { code }),
	approveRequest: (code: string) => post<{ device: DeviceView }>("/api/auth/pairing/requests/approve", { code }),
	denyRequest: (code: string) => post<{ device: DeviceView }>("/api/auth/pairing/requests/deny", { code }),
	listDevices: () => call<{ devices: DeviceSession[] }>("/api/auth/devices").then((body) => body.devices),
	revokeDevice: (id: string) => call<unknown>(`/api/auth/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

const KINDS: readonly DeviceKind[] = ["desktop", "mobile", "browser"];

export function parseDeviceKind(value: string | null): DeviceKind | null {
	return KINDS.find((kind) => kind === value) ?? null;
}

const BROWSERS: ReadonlyArray<[RegExp, string]> = [
	[/Edg\//, "Edge"],
	[/Firefox\//, "Firefox"],
	[/Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];

const SYSTEMS: ReadonlyArray<[RegExp, string]> = [
	[/iPhone/, "iPhone"],
	[/iPad/, "iPad"],
	[/Android/, "Android"],
	[/Mac OS X|Macintosh/, "macOS"],
	[/Windows/, "Windows"],
	[/Linux/, "Linux"],
];

function firstMatch(userAgent: string, table: ReadonlyArray<[RegExp, string]>): string | null {
	return table.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}

/** A guess at what this device is, from its user agent. */
export function guessDevice(userAgent: string = navigator.userAgent): DeviceView {
	const appName = window.__ANTRE_APP__?.deviceName;
	if (appName) return { name: appName, kind: "mobile" };
	const browser = firstMatch(userAgent, BROWSERS) ?? "Browser";
	const system = firstMatch(userAgent, SYSTEMS);
	return {
		name: system ? `${browser} on ${system}` : browser,
		kind: /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) ? "mobile" : "browser",
	};
}

/** Seconds left before `expiresIn` (from when `startedAt` was set) runs out. */
export function useCountdown(expiresIn: number | null, startedAt: number | null): number {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (expiresIn === null) return undefined;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [expiresIn, startedAt]);
	if (expiresIn === null || startedAt === null) return 0;
	// Until its first tick, `now` is the time the page was opened.
	const elapsed = Math.max(0, now - startedAt);
	return Math.max(0, Math.ceil(expiresIn - elapsed / 1000));
}

export function formatCountdown(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/** How often pending codes are checked. */
export const POLL_INTERVAL_MS = 2000;
