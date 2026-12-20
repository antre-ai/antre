// ── Sub-agent result cards ──────────────────────────────────
//
// When a background sub-agent finishes, the server asks the parent agent to
// report on it with a user-role message carrying a `sub_agent` origin. The
// agent reads the text; the transcript shows this card instead.

import { Badge } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Notice } from "../../../components/ui/Notice";
import { Prose } from "../../../components/ui/Prose";
import { cutTipAttributes } from "../../../components/ui/Tooltip";
import { formatDuration } from "../../../format";
import { useTranslation } from "../../../i18n";
import type { SubAgentNotice } from "../delegation";
import { OUTCOME_TONES } from "./BackgroundTaskCard";
import { Markdown } from "./Markdown";
import type { UserItem } from "./model";

interface SubAgentCardProps {
	notice: SubAgentNotice;
	item: UserItem;
}

export function SubAgentCard({ notice, item }: SubAgentCardProps) {
	const { t } = useTranslation("chat");
	const outcome = notice.outcome === "failed" ? "failed" : "completed";
	const result = notice.result.trim();
	return (
		<Card
			icon="users"
			title={t("delegation.card.title")}
			actions={
				<>
					<Badge tone={OUTCOME_TONES[outcome]}>{t(`delegation.card.${outcome}`)}</Badge>
					<span className="an-type-small text-ink-muted">{formatDuration(notice.durationMs)}</span>
				</>
			}
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-task-id={notice.taskId}
			data-outcome={outcome}
			data-testid="sub-agent-card"
		>
			<div className="sub-agent-task" {...cutTipAttributes(notice.task)}>
				{notice.task}
			</div>
			<div className="sub-agent-meta">
				<code>{notice.preset ? `${notice.preset} · ${notice.model}` : notice.model}</code>
				<span>{t("delegation.card.toolCalls", { count: notice.toolCallsMade })}</span>
			</div>
			{notice.error ? (
				<Notice compact tone="error" live="off">
					{notice.error}
				</Notice>
			) : null}
			{result ? (
				<Disclosure label={t("delegation.card.result")} defaultOpen={outcome === "completed"}>
					<Prose className="sub-agent-result">
						<Markdown text={result} />
					</Prose>
				</Disclosure>
			) : null}
			<Disclosure label={t("goal.marker.sent")}>
				<CodeBlock label={t("goal.marker.sent")} text={item.text} wrap className="max-h-64" />
			</Disclosure>
		</Card>
	);
}
