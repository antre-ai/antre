// ── Sub-agent result cards ──────────────────────────────────
//
// When a background sub-agent finishes, the server asks the parent agent to
// report on it with a user-role message carrying a `sub_agent` origin. The
// agent reads the text; the transcript shows this card instead.

import { useState } from "preact/hooks";
import { useTranslation } from "../../../i18n";
import type { SubAgentNotice } from "../delegation";
import { Markdown } from "./Markdown";
import type { UserItem } from "./model";
import { formatElapsed } from "./tools/ToolCallCard";

interface SubAgentCardProps {
	notice: SubAgentNotice;
	item: UserItem;
}

export function SubAgentCard({ notice, item }: SubAgentCardProps) {
	const { t } = useTranslation("chat");
	const [showSent, setShowSent] = useState(false);
	const tone = notice.outcome === "failed" ? "failed" : "completed";
	const result = notice.result.trim();
	return (
		<div
			className={`msg bg-task-card sub-agent-card bg-task-${tone}`}
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-task-id={notice.taskId}
			data-testid="sub-agent-card"
		>
			<div className="bg-task-head">
				<span className="icon icon-sm icon-users" aria-hidden="true" />
				<span className="bg-task-label">
					{tone === "failed" ? t("delegation.card.failed") : t("delegation.card.finished")}
				</span>
				<span className={`delegation-status delegation-status-${tone}`}>{t(`delegation.status.${tone}`)}</span>
				<span className="bg-task-duration">{formatElapsed(notice.durationMs)}</span>
			</div>
			<div className="sub-agent-task" title={notice.task}>
				{notice.task}
			</div>
			<div className="sub-agent-meta">
				<code>{notice.preset ? `${notice.preset} · ${notice.model}` : notice.model}</code>
				<span>{t("delegation.card.toolCalls", { count: notice.toolCallsMade })}</span>
			</div>
			{notice.error ? <div className="delegation-error">{notice.error}</div> : null}
			{result ? (
				<details className="bg-task-output" open={tone === "completed"}>
					<summary>{t("delegation.card.result")}</summary>
					<div className="sub-agent-result">
						<Markdown text={result} />
					</div>
				</details>
			) : null}
			<button
				type="button"
				className="sub-agent-sent-toggle"
				aria-expanded={showSent}
				onClick={() => setShowSent(!showSent)}
			>
				{t("goal.marker.sent")}
			</button>
			{showSent ? <pre className="goal-turn-sent">{item.text}</pre> : null}
		</div>
	);
}
