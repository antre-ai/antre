// The last events one webhook received, and what became of them.

import type { VNode } from "preact";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatDateTime, formatDuration } from "../../format";
import { t } from "../../i18n";
import { type Delivery, deliveries, deliveriesError, openDeliveries, openedWebhook, webhooks } from "./webhook-store";

const STATUS_TONES: Record<string, Tone> = {
	completed: "ok",
	failed: "error",
	processing: "warn",
	rejected: "error",
};

function DeliveryRow({ delivery }: { delivery: Delivery }): VNode {
	const { status, eventType, receivedAt, durationMs, sessionKey } = delivery;
	return (
		<ListRow
			title={eventType || t("settings:webhooks.unnamedEvent")}
			badges={
				<Badge tone={STATUS_TONES[status] ?? "neutral"}>
					{t(`settings:webhooks.status.${status}`, { defaultValue: status })}
				</Badge>
			}
			meta={
				<>
					<div>{[formatDateTime(receivedAt), formatDuration(durationMs)].filter(Boolean).join(" · ")}</div>
					{sessionKey ? <code className="font-code">{sessionKey}</code> : null}
				</>
			}
		/>
	);
}

function DeliveryList({ label }: { label: string }): VNode {
	const rows = deliveries.value;
	if (deliveriesError.value) {
		return (
			<Notice
				tone="error"
				actions={
					<Button size="sm" onClick={() => openDeliveries(openedWebhook.value as string)}>
						{t("common:actions.retry")}
					</Button>
				}
			>
				{deliveriesError.value}
			</Notice>
		);
	}
	if (rows === null) return <Loading />;
	if (rows.length === 0) {
		return (
			<EmptyState icon="webhook" title={t("settings:webhooks.noDeliveries")}>
				{t("settings:webhooks.noDeliveriesHint")}
			</EmptyState>
		);
	}
	return (
		<List label={label}>
			{rows.map((delivery) => (
				<DeliveryRow key={delivery.id} delivery={delivery} />
			))}
		</List>
	);
}

export function WebhookDeliveries(): VNode {
	const webhook = webhooks.value.find((other) => other.id === openedWebhook.value);
	const title = t("settings:webhooks.deliveriesTitle", { name: webhook?.name || t("settings:webhooks.webhook") });
	return (
		<Page scrolls>
			<PageHeader
				title={title}
				onBack={() => {
					openedWebhook.value = null;
				}}
			/>
			<DeliveryList label={title} />
		</Page>
	);
}
