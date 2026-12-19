import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Dialog } from "../../components/ui/Dialog";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatDateTime } from "../../format";
import { t, useTranslation } from "../../i18n";
import { reasonOf } from "../../refusal";
import type { ConnectorDataset, ConnectorItem } from "../../types/connector";
import { connectorRpc } from "./rpc";

const PREVIEW_LIMIT = 25;
const PREVIEW_TEXT_LIMIT = 12_000;

interface PreviewDialogProps {
	dataset: ConnectorDataset;
	onClose: () => void;
}

function kindLabel(kind: string): string {
	return t(`connectors:datasets.itemKinds.${kind}`, { defaultValue: kind });
}

function previewJson(item: ConnectorItem): string {
	const text = JSON.stringify(item.bodyJson, null, 2);
	return text.length <= PREVIEW_TEXT_LIMIT ? text : `${text.slice(0, PREVIEW_TEXT_LIMIT)}\n…`;
}

/** The newest items kept in a dataset, as they were received. */
export function PreviewDialog({ dataset, onClose }: PreviewDialogProps): VNode {
	const { t } = useTranslation("connectors");
	const [items, setItems] = useState<ConnectorItem[] | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		connectorRpc("connectors.items.query", {
			datasetId: dataset.id,
			limit: PREVIEW_LIMIT,
			offset: 0,
			includeDeleted: false,
		})
			.then((payload) => {
				if (active) setItems(payload.items);
			})
			.catch((caught: unknown) => {
				if (active) setError(reasonOf(caught));
			});
		return () => {
			active = false;
		};
	}, [dataset.id]);

	return (
		<Dialog
			open
			onClose={onClose}
			title={t("datasets.previewTitle")}
			subtitle={dataset.name}
			size="lg"
			footer={<Button onClick={onClose}>{t("close")}</Button>}
		>
			{items || error ? null : <Loading />}
			{error ? (
				<Notice tone="error" title={t("datasets.previewFailed")}>
					{error}
				</Notice>
			) : null}
			{items?.length === 0 ? <EmptyState icon="archive" title={t("datasets.previewEmpty")} /> : null}
			{items && items.length >= PREVIEW_LIMIT ? (
				<p className="an-type-small text-ink-muted">{t("datasets.previewNewest", { limit: PREVIEW_LIMIT })}</p>
			) : null}
			{items?.map((item) => (
				<CodeBlock
					key={item.id}
					showLabel
					wrap
					label={`${kindLabel(item.kind)} · ${formatDateTime(item.occurredAt || item.updatedAt || item.storedAt)}`}
					text={previewJson(item)}
				/>
			))}
		</Dialog>
	);
}
