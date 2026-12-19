// ── Webhooks page (Preact + Signals) ────────────────────────

import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { DeletedAccountNotice } from "../components/AccountSelect";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Switch } from "../components/ui/Checkbox";
import { CodeBlock } from "../components/ui/CodeBlock";
import { ExternalLink } from "../components/ui/ExternalLink";
import { List, ListRow } from "../components/ui/List";
import { MenuButton, type MenuSpec } from "../components/ui/Menu";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { EmptyState } from "../components/ui/States";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { agentDisplayName, sendRpc } from "../helpers";
import { t } from "../i18n";
import { useFocusBack, useRowFocus } from "../row-focus";
import { refusalReason } from "../rpc-error";
import { connected } from "../signals";
import { copyToClipboard, showToast } from "../ui";
import { WebhookDeliveries } from "./webhooks/WebhookDeliveries";
import { WebhookDialog } from "./webhooks/WebhookDialog";
import {
	editedWebhook,
	fetchPublicBaseUrl,
	loadWebhooks,
	openDeliveries,
	openedWebhook,
	resetWebhooks,
	sourceLabel,
	type Webhook,
	webhookAddress,
	webhooks,
	webhooksError,
} from "./webhooks/webhook-store";

function webhookFacts(webhook: Webhook): string {
	return [
		sourceLabel(webhook.sourceProfile || "generic"),
		webhook.agentId ? t("settings:webhooks.agentLabel", { name: agentDisplayName(webhook.agentId) }) : "",
		webhook.deliveryCount ? t("settings:webhooks.deliveryCount", { count: webhook.deliveryCount }) : "",
	]
		.filter(Boolean)
		.join(" \u00B7 ");
}

/** The signatures of the other modes cannot be written by hand. */
const SECRET_HEADERS: Record<string, string> = {
	static_header: "X-Webhook-Secret: ",
	bearer: "Authorization: Bearer ",
	gitlab_token: "X-Gitlab-Token: ",
};

function testCommand(address: string, authMode = ""): string {
	const header = SECRET_HEADERS[authMode];
	const secret = header ? `\n  -H '${header}YOUR_SECRET' \\` : "";
	return `curl -sk -X POST ${address} \\${secret}
  -H 'Content-Type: application/json' \\
  -d '{"event": "test", "timestamp": "${new Date().toISOString()}"}'`;
}

async function switchWebhook(webhook: Webhook, enabled: boolean): Promise<void> {
	const res = await sendRpc("webhooks.update", { id: webhook.id, patch: { enabled } });
	if (!res?.ok) {
		const error = refusalReason(res?.error);
		showToast(t("settings:webhooks.updateFailed", { name: webhook.name, error }), "error");
	}
	loadWebhooks();
}

interface WebhookRowProps {
	webhook: Webhook;
	onOpenDeliveries: (webhook: Webhook) => void;
	onDelete: (webhook: Webhook) => void;
}

function WebhookRow({ webhook, onOpenDeliveries, onDelete }: WebhookRowProps): VNode {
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
				id: "copy-test",
				label: t("settings:webhooks.copyTest"),
				icon: "copy",
				onSelect: () => void copyToClipboard(testCommand(address, webhook.authMode), t("settings:webhooks.testCopied")),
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
			data-webhook-id={webhook.id}
			title={webhook.name}
			meta={
				<>
					{webhook.description ? <div className="text-ink">{webhook.description}</div> : null}
					<div>{webhookFacts(webhook)}</div>
				</>
			}
			actions={
				<>
					<Switch
						label={t("settings:webhooks.enabledNamed", { name: webhook.name })}
						hideLabel
						checked={webhook.enabled}
						onChange={(enabled) => void switchWebhook(webhook, enabled)}
					/>
					<Button size="sm" data-opens="deliveries" onClick={() => onOpenDeliveries(webhook)}>
						{t("settings:webhooks.deliveries")}
					</Button>
					<MenuButton label={menu.label} getMenu={() => menu} />
				</>
			}
		>
			<CodeBlock label={t("settings:webhooks.address")} text={address} wrap />
			{webhook.accountRemovedLabel ? <DeletedAccountNotice name={webhook.accountRemovedLabel} /> : null}
		</ListRow>
	);
}

function WebhooksList({ onOpenDeliveries }: Pick<WebhookRowProps, "onOpenDeliveries">): VNode {
	const { listRef, leaving } = useRowFocus(webhooks.value.map((webhook) => webhook.id));

	async function onDelete(webhook: Webhook): Promise<void> {
		const yes = await confirmAction({
			title: t("settings:webhooks.deleteConfirm", { name: webhook.name }),
			text: t("settings:webhooks.deleteConfirmText"),
			confirmLabel: t("settings:webhooks.deleteBtn"),
			tone: "danger",
		});
		if (!yes) return;
		leaving(webhook.id);
		const res = await sendRpc("webhooks.delete", { id: webhook.id });
		if (!res?.ok) {
			const error = refusalReason(res?.error);
			showToast(t("settings:webhooks.deleteFailed", { name: webhook.name, error }), "error");
		}
		loadWebhooks();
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
	const hasWebhooks = webhooks.value.length > 0;
	// After a failure, no webhook on screen does not mean that there is none.
	const isEmpty = !(hasWebhooks || webhooksError.value);
	return (
		<Page>
			<PageHeader title={t("settings:nav.items.webhooks")} actions={isEmpty ? undefined : createButton} />
			{webhooksError.value ? (
				<Notice
					tone="error"
					actions={
						<Button size="sm" onClick={loadWebhooks}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{webhooksError.value}
				</Notice>
			) : null}
			<div ref={listRef}>
				{isEmpty ? (
					<EmptyState icon="webhook" title={t("settings:webhooks.none")} action={createButton}>
						{t("settings:webhooks.noneHint")}
					</EmptyState>
				) : null}
				{hasWebhooks ? (
					<List label={t("settings:nav.items.webhooks")}>
						{webhooks.value.map((webhook) => (
							<WebhookRow
								key={webhook.id}
								webhook={webhook}
								onOpenDeliveries={onOpenDeliveries}
								onDelete={(gone) => void onDelete(gone)}
							/>
						))}
					</List>
				) : null}
			</div>
			{hasWebhooks ? (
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
			) : null}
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
	const backTo = useFocusBack(openedWebhook.value !== null);
	return (
		<div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			{openedWebhook.value === null ? (
				<WebhooksList
					onOpenDeliveries={(webhook) => {
						backTo(`[data-webhook-id="${webhook.id}"] [data-opens="deliveries"]`);
						openDeliveries(webhook.id);
					}}
				/>
			) : (
				<WebhookDeliveries />
			)}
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
	resetWebhooks();
	void fetchPublicBaseUrl();
	render(<WebhooksPage />, container);
}

export function teardownWebhooks(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}
