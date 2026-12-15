// ── Compaction divider ──────────────────────────────────────
//
// Compaction no longer deletes messages: the model continues from a summary
// while everything above stays in the transcript. This divider marks where,
// with the summary the model got one click away.

import { useState } from "preact/hooks";
import { useTranslation } from "../../../i18n";
import { Markdown } from "./Markdown";
import type { CompactionItem } from "./model";

interface CompactionDividerProps {
	item: CompactionItem;
}

export function CompactionDivider({ item }: CompactionDividerProps) {
	const { t } = useTranslation("chat");
	const [open, setOpen] = useState(false);
	const hasSummary = item.summary.trim().length > 0;
	return (
		<div
			className="msg compaction-divider"
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-testid="compaction-divider"
		>
			<button
				type="button"
				className="compaction-divider-head"
				aria-expanded={open}
				disabled={!hasSummary}
				onClick={() => setOpen(!open)}
			>
				<span className="compaction-divider-line" aria-hidden="true" />
				<span className="compaction-divider-label">{t("compactionDivider.label")}</span>
				{item.compactedMessages > 0 ? (
					<span className="compaction-divider-count">
						{t("compactionDivider.messages", { count: item.compactedMessages })}
					</span>
				) : null}
				{hasSummary ? (
					<span className={`an-i an-i--sm ${open ? "an-i-chevron-down" : "an-i-chevron-right"}`} aria-hidden="true" />
				) : null}
				<span className="compaction-divider-line" aria-hidden="true" />
			</button>
			{open ? (
				<div className="compaction-divider-body">
					<p className="compaction-divider-note">
						{item.legacy ? t("compactionDivider.legacyNote") : t("compactionDivider.note")}
					</p>
					<div className="compaction-divider-summary">
						<Markdown text={item.summary} />
					</div>
				</div>
			) : null}
		</div>
	);
}
