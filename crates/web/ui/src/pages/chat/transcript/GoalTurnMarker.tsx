// ── Goal turn markers ───────────────────────────────────────
//
// Each goal turn starts with a user-role message the server sends in the
// user's place. The agent reads the text; the transcript shows this thin
// marker instead, with the full message one click away.

import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { cutTipAttributes } from "../../../components/ui/Tooltip";
import { useTranslation } from "../../../i18n";
import { type GoalTurnNotice, goalReasonText } from "../goal";
import type { UserItem } from "./model";

interface GoalTurnMarkerProps {
	notice: GoalTurnNotice;
	item: UserItem;
}

export function GoalTurnMarker({ notice, item }: GoalTurnMarkerProps) {
	const { t } = useTranslation("chat");
	const [open, setOpen] = useState(false);
	const turn =
		notice.maxTurns === undefined
			? t("goal.turnsUnlimited", { used: notice.turn })
			: t("goal.turns", { used: notice.turn, max: notice.maxTurns });
	const summary = notice.failedCheck
		? t("goal.marker.failedCheck", { command: notice.failedCheck })
		: notice.nextStep
			? t("goal.marker.next", { step: notice.nextStep })
			: notice.phase === "start"
				? notice.objective
				: "";
	const reason = goalReasonText(notice.reason, notice.reasonCode);
	return (
		<div
			className="goal-turn"
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-phase={notice.phase}
			data-testid="goal-turn"
		>
			<Button
				variant="ghost"
				size="sm"
				block
				icon="target"
				iconEnd={open ? "chevron-down" : "chevron-right"}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				<span className="goal-turn-head">
					<span className="goal-turn-label">
						{notice.phase === "start" ? t("goal.marker.started") : t("goal.marker.continued")}
					</span>
					<span className="goal-turn-count">{turn}</span>
					{summary ? (
						<span className="goal-turn-summary" {...cutTipAttributes(summary)}>
							{summary}
						</span>
					) : null}
				</span>
			</Button>
			{open ? (
				<div className="goal-turn-body">
					{summary ? <p className="text-ink">{summary}</p> : null}
					{reason ? <p>{t("goal.marker.why", { reason })}</p> : null}
					<CodeBlock label={t("goal.marker.sent")} text={item.text} showLabel wrap data-testid="goal-turn-sent" />
				</div>
			) : null}
		</div>
	);
}
