// The last events one webhook received, and what became of them.

import type { VNode } from "preact";
import { Badge, type Tone } from "../../components/ui/Badge";
import { PageHeader } from "../../components/ui/Card";
import { List, ListRow } from "../../components/ui/List";
import { Page } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatDateTime, formatDuration } from "../../format";
import { t } from "../../i18n";
import { type Delivery, deliveries, openedWebhook, webhooks } from "./webhook-store";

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
			title={eventType || "\u2014"}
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

export function WebhookDeliveries(): VNode {
	const webhook = webhooks.value.find((other) => other.id === openedWebhook.value);
	const title = t("settings:webhooks.deliveriesTitle", { name: webhook?.name || t("settings:webhooks.webhook") });
	const rows = deliveries.value;
	return (
		<Page>
			<PageHeader
				title={title}
				onBack={() => {
					openedWebhook.value = null;
				}}
			/>
			{rows === null ? (
				<Loading />
			) : rows.length === 0 ? (
				<EmptyState icon="webhook" title={t("settings:webhooks.noDeliveries")} />
			) : (
				<List label={title}>
					{rows.map((delivery) => (
						<DeliveryRow key={delivery.id} delivery={delivery} />
					))}
				</List>
			)}
		</Page>
	);
}
