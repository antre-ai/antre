import { signal } from "@preact/signals";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";

// ── Types ───────────────────────────────────────────────────

export interface Webhook {
	id: string;
	publicId: string;
	name: string;
	description?: string;
	enabled: boolean;
	sourceProfile?: string;
	agentId?: string;
	model?: string;
	/** Name of the webhook's account when it was deleted. */
	accountRemovedLabel?: string | null;
	accountId?: string | null;
	authMode?: string;
	/** Redacted: only says that there is one. */
	authConfig?: unknown;
	sessionMode?: string;
	systemPromptSuffix?: string;
	deliveryCount?: number;
}

export interface WebhookProfile {
	id: string;
	displayName: string;
	defaultAuthMode?: string;
}

export interface Delivery {
	id: string;
	status: string;
	eventType?: string;
	receivedAt?: string;
	durationMs?: number;
	sessionKey?: string;
}

// ── State ───────────────────────────────────────────────────

export const webhooks = signal<Webhook[]>([]);
/** Why the last `webhooks.list` failed: the webhooks shown are then older. */
export const webhooksError = signal<string | null>(null);
export const profiles = signal<WebhookProfile[]>([]);
/** The webhook in the dialog; null when it is closed. */
export const editedWebhook = signal<Webhook | "new" | null>(null);
/** Id of the webhook whose deliveries are shown, in place of the list. */
export const openedWebhook = signal<string | null>(null);
/** Null while they load, and after a failure. */
export const deliveries = signal<Delivery[] | null>(null);
export const deliveriesError = signal<string | null>(null);
const publicBaseUrl = signal("");

/** Starts again from what came with the page. */
export function resetWebhooks(): void {
	webhooks.value = (gon.get("webhooks") as Webhook[] | null) || [];
	webhooksError.value = null;
	profiles.value = (gon.get("webhook_profiles") as WebhookProfile[] | null) || [];
	editedWebhook.value = null;
	openedWebhook.value = null;
	deliveries.value = null;
}

/** Sources the server signs for, but describes no profile of. */
const BRANDS: Record<string, string> = { linear: "Linear", pagerduty: "PagerDuty", sentry: "Sentry" };

/** Services keep their brand name; "Generic" is a word. */
export function sourceLabel(id: string): string {
	if (id === "generic") return t("settings:webhooks.generic");
	return profiles.value.find((profile) => profile.id === id)?.displayName || BRANDS[id] || id;
}

/** Where the service sends its events. */
export function webhookAddress(webhook: Webhook): string {
	return `${publicBaseUrl.value || window.location.origin}/api/webhooks/ingest/${webhook.publicId}`;
}

// ── Calls ───────────────────────────────────────────────────

export function loadWebhooks(): void {
	sendRpc("webhooks.list", {}).then((res) => {
		if (res?.ok) webhooks.value = (res.payload as Webhook[]) || [];
		webhooksError.value = res?.ok ? null : t("settings:webhooks.loadFailed", { error: refusalReason(res?.error) });
	});
}

export function openDeliveries(webhookId: string): void {
	openedWebhook.value = webhookId;
	deliveries.value = null;
	deliveriesError.value = null;
	sendRpc("webhooks.deliveries", { webhookId, limit: 50, offset: 0 }).then((res) => {
		if (openedWebhook.value !== webhookId) return;
		if (res?.ok) deliveries.value = (res.payload as Delivery[]) || [];
		else deliveriesError.value = t("settings:webhooks.deliveriesFailed", { error: refusalReason(res?.error) });
	});
}

async function statusOf<T>(url: string): Promise<T | null> {
	const response = await fetch(url);
	return response.ok ? ((await response.json()) as T) : null;
}

/** The address seen from the internet: ngrok, else a Tailscale funnel, else this page's. */
export async function fetchPublicBaseUrl(): Promise<void> {
	let found = window.location.origin;
	try {
		const ngrok = await statusOf<{ public_url?: string }>("/api/ngrok/status");
		if (ngrok?.public_url) {
			found = ngrok.public_url;
		} else {
			const tailscale = await statusOf<{ mode?: string; url?: string }>("/api/tailscale/status");
			if (tailscale?.mode === "funnel" && tailscale.url) found = tailscale.url;
		}
	} catch {
		/* this page's address stays */
	}
	publicBaseUrl.value = found.replace(/\/$/, "");
}
