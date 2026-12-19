// ── Files waiting in the composer ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Chip } from "../../components/ui/Chip";
import { formatBytes } from "../../format";
import { useTranslation } from "../../i18n";
import { getPendingAttachments, type PendingAttachment, removePendingAttachments } from "../../media-drop";
import { keepFocusAfter } from "./keep-focus-after";

/** A picture too large to be sent inline still has a thumbnail. */
function useThumbnail({ dataUrl, mimeType, file }: PendingAttachment): string | undefined {
	const [url, setUrl] = useState(dataUrl);
	useEffect(() => {
		if (dataUrl || !mimeType.startsWith("image/")) return;
		const created = URL.createObjectURL(file);
		setUrl(created);
		return () => URL.revokeObjectURL(created);
	}, [file]);
	return url;
}

function Attachment({ attachment }: { attachment: PendingAttachment }): VNode {
	const { t } = useTranslation("common");
	const thumbnail = useThumbnail(attachment);
	const { name, mimeType, sizeBytes } = attachment;
	const size = formatBytes(sizeBytes);
	return (
		<li className="min-w-0">
			<Chip
				icon={thumbnail ? <img className="composer-attachments__thumb" src={thumbnail} alt={name} /> : "file"}
				title={`${name} · ${mimeType} · ${size}`}
				removeLabel={`${t("actions.remove")} ${name}`}
				onRemove={() => void keepFocusAfter(() => removePendingAttachments([attachment]))}
			>
				<span className="flex min-w-0 gap-1">
					<span className="truncate">{name}</span>
					<span className="shrink-0 text-ink-muted">{size}</span>
				</span>
			</Chip>
		</li>
	);
}

export function Attachments(): VNode | null {
	const { t } = useTranslation("chat");
	const attachments = getPendingAttachments();
	if (attachments.length === 0) return null;
	return (
		<ul className="composer-attachments" aria-label={t("media.attached")}>
			{attachments.map((attachment) => (
				<Attachment key={attachment.id} attachment={attachment} />
			))}
		</ul>
	);
}
