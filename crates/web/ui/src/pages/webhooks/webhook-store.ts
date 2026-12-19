import { signal } from "@preact/signals";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";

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
export const profiles = signal<WebhookProfile[]>([]);
/** The webhook in the dialog; null when it is closed. */
export const editedWebhook = signal<Webhook | "new" | null>(null);
/** Id of the webhook whose deliveries are shown, in place of the list. */
export const openedWebhook = signal<string | null>(null);
/** Null while they load. */
export const deliveries = signal<Delivery[] | null>(null);
const publicBaseUrl = signal("");

/** Starts again from what came with the page. */
export function resetWebhooks(): void {
	webhooks.value = (gon.get("webhooks") as Webhook[] | null) || [];
	profiles.value = (gon.get("webhook_profiles") as WebhookProfile[] | null) || [];
	editedWebhook.value = null;
	openedWebhook.value = null;
	deliveries.value = null;
}

/** Services keep their brand name; "Generic" is a word. */
export function profileLabel(profile: WebhookProfile): string {
	return profile.id === "generic" ? t("settings:webhooks.generic") : profile.displayName;
}

/** Where the service sends its events. */
export function webhookAddress(webhook: Webhook): string {
	return `${publicBaseUrl.value || window.location.origin}/api/webhooks/ingest/${webhook.publicId}`;
}

// ── Calls ───────────────────────────────────────────────────

export function loadWebhooks(): void {
	sendRpc("webhooks.list", {}).then((res) => {
		if (res?.ok) webhooks.value = (res.payload as Webhook[]) || [];
	});
}

export function openDeliveries(webhookId: string): void {
	openedWebhook.value = webhookId;
	deliveries.value = null;
	sendRpc("webhooks.deliveries", { webhookId, limit: 50, offset: 0 }).then((res) => {
		if (openedWebhook.value !== webhookId) return;
		deliveries.value = res?.ok ? (res.payload as Delivery[]) || [] : [];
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
