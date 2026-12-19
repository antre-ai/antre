// ── Webhooks page (Preact + Signals) ────────────────────────

import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { DeletedAccountNotice } from "../components/AccountSelect";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Switch } from "../components/ui/Checkbox";
import { CopyButton, CopyField } from "../components/ui/CopyButton";
import { ExternalLink } from "../components/ui/ExternalLink";
import { List, ListRow } from "../components/ui/List";
import { MenuButton, type MenuSpec } from "../components/ui/Menu";
import { Page } from "../components/ui/Page";
import { EmptyState } from "../components/ui/States";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { useRowFocus } from "../row-focus";
import { connected } from "../signals";
import { WebhookDeliveries } from "./webhooks/WebhookDeliveries";
import { WebhookDialog } from "./webhooks/WebhookDialog";
import {
	editedWebhook,
	fetchPublicBaseUrl,
	loadWebhooks,
	openDeliveries,
	openedWebhook,
	profileLabel,
	profiles,
	resetWebhooks,
	type Webhook,
	webhookAddress,
	webhooks,
} from "./webhooks/webhook-store";

function webhookFacts(webhook: Webhook): string {
	const profile = profiles.value.find((other) => other.id === webhook.sourceProfile);
	return [
		profile ? profileLabel(profile) : webhook.sourceProfile || t("settings:webhooks.generic"),
		webhook.agentId ? t("settings:webhooks.agentLabel", { id: webhook.agentId }) : "",
		webhook.deliveryCount ? t("settings:webhooks.deliveryCount", { count: webhook.deliveryCount }) : "",
	]
		.filter(Boolean)
		.join(" \u00B7 ");
}

function testCommand(address: string): string {
	return `curl -sk -X POST ${address} \\
  -H 'Content-Type: application/json' \\
  -d '{"event": "test", "timestamp": "${new Date().toISOString()}"}'`;
}

interface WebhookRowProps {
	webhook: Webhook;
	onDelete: (webhook: Webhook) => void;
}

function WebhookRow({ webhook, onDelete }: WebhookRowProps): VNode {
	const address = webhookAddress(webhook);
	const menu: MenuSpec = {
		label: t("chat:a11y.actionsFor", { name: webhook.name }),
		items: [
			{
				id: "edit",
				label: t("settings:webhooks.edit"),
				icon: "edit",
				onSelect: () => {
					editedWebhook.value = webhook;
				},
			},
			{
				id: "delete",
				label: t("common:actions.delete"),
				icon: "trash",
				danger: true,
				onSelect: () => onDelete(webhook),
			},
		],
	};
	return (
		<ListRow
			title={webhook.name}
			badges={
				<Badge tone={webhook.enabled ? "ok" : "neutral"}>
					{webhook.enabled ? t("settings:webhooks.active") : t("settings:webhooks.paused")}
				</Badge>
			}
			meta={webhookFacts(webhook)}
			actions={
				<>
					<Switch
						label={t("settings:webhooks.enable")}
						hideLabel
						checked={webhook.enabled}
						onChange={(enabled) => {
							sendRpc("webhooks.update", { id: webhook.id, patch: { enabled } }).then(loadWebhooks);
						}}
					/>
					<Button size="sm" onClick={() => openDeliveries(webhook.id)}>
						{t("settings:webhooks.deliveries")}
					</Button>
					<MenuButton label={menu.label} getMenu={() => menu} />
				</>
			}
		>
			<div className="flex flex-wrap items-center gap-2">
				<div className="flex-1 min-w-60">
					<CopyField value={address} label={t("settings:webhooks.address")} />
				</div>
				<CopyButton size="md" text={() => testCommand(address)} label={t("settings:webhooks.copyTest")} />
			</div>
			{webhook.accountRemovedLabel ? <DeletedAccountNotice name={webhook.accountRemovedLabel} /> : null}
		</ListRow>
	);
}

function WebhooksList(): VNode {
	const { listRef, leaving } = useRowFocus(webhooks.value.map((webhook) => webhook.id));

	async function onDelete(webhook: Webhook): Promise<void> {
		const yes = await confirmAction({
			title: t("settings:webhooks.deleteConfirm", { name: webhook.name }),
			text: t("settings:webhooks.deleteConfirmText"),
			confirmLabel: t("common:actions.delete"),
			tone: "danger",
		});
		if (!yes) return;
		leaving(webhook.id);
		sendRpc("webhooks.delete", { id: webhook.id }).then(loadWebhooks);
	}

	const createButton = (
		<Button
			variant="primary"
			icon="plus"
			onClick={() => {
				editedWebhook.value = "new";
			}}
		>
			{t("settings:webhooks.create")}
		</Button>
	);
	const isEmpty = webhooks.value.length === 0;
	return (
		<Page>
			<PageHeader title={t("settings:nav.items.webhooks")} actions={isEmpty ? undefined : createButton} />
			<div ref={listRef}>
				{isEmpty ? (
					<EmptyState icon="webhook" title={t("settings:webhooks.none")} action={createButton} />
				) : (
					<List label={t("settings:nav.items.webhooks")}>
						{webhooks.value.map((webhook) => (
							<WebhookRow key={webhook.id} webhook={webhook} onDelete={(gone) => void onDelete(gone)} />
						))}
					</List>
				)}
			</div>
			<p className="m-0 an-type-small text-ink-muted">
				<RichText
					text={t("settings:webhooks.testHint")}
					tags={{
						link: (children, key) => (
							<ExternalLink key={key} href="https://hoppscotch.io/download">
								{children}
							</ExternalLink>
						),
					}}
				/>
			</p>
		</Page>
	);
}

function WebhooksPage(): VNode {
	// Deleting an account anywhere changes what the webhooks say.
	useEffect(() => {
		if (connected.value) loadWebhooks();
		return onEvent("providers.accounts.changed", loadWebhooks);
	}, [connected.value]);
	const edited = editedWebhook.value;
	return (
		<div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			{openedWebhook.value ? <WebhookDeliveries /> : <WebhooksList />}
			{edited ? (
				<WebhookDialog
					webhook={edited === "new" ? null : edited}
					onClose={() => {
						editedWebhook.value = null;
					}}
				/>
			) : null}
		</div>
	);
}

let containerRef: HTMLElement | null = null;

export function initWebhooks(container: HTMLElement): void {
	containerRef = container;
	container.style.cssText = "padding:0;overflow:hidden;";
	resetWebhooks();
	void fetchPublicBaseUrl();
	render(<WebhooksPage />, container);
}

export function teardownWebhooks(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}
