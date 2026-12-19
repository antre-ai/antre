// ── Compaction divider ──────────────────────────────────────
//
// Compaction no longer deletes messages: the model continues from a summary
// while everything above stays in the transcript. This divider marks where,
// with the summary the model got one click away.

import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Prose } from "../../../components/ui/Prose";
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
	const label = (
		<span className="compaction-divider-label">
			<span>{t("compactionDivider.label")}</span>
			{item.compactedMessages > 0 ? (
				<span className="text-ink-muted">{t("compactionDivider.messages", { count: item.compactedMessages })}</span>
			) : null}
		</span>
	);
	return (
		<div
			className="compaction-divider"
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-testid="compaction-divider"
		>
			<div className="compaction-divider-head">
				{hasSummary ? (
					<Button
						variant="ghost"
						size="sm"
						longLabel="wrap"
						iconEnd={open ? "chevron-down" : "chevron-right"}
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						{label}
					</Button>
				) : (
					<span className="an-type-caption">{label}</span>
				)}
			</div>
			{open ? (
				<div className="compaction-divider-body">
					<p>{item.legacy ? t("compactionDivider.legacyNote") : t("compactionDivider.note")}</p>
					<Prose size="sm" data-testid="compaction-summary">
						<Markdown text={item.summary} />
					</Prose>
				</div>
			) : null}
		</div>
	);
}
