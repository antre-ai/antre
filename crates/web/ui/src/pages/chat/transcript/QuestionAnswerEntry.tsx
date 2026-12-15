// ── Agent questions in the transcript ───────────────────────
//
// An `ask_user` call shows as a compact question and its answer, not as a
// tool card or a user bubble: the answer went back to the agent as the
// tool's result.

import { useTranslation } from "../../../i18n";
import type { ToolItem } from "./model";
import { arg, resultRecord, str } from "./tools/shared";

export const ASK_USER_TOOL = "ask_user";

export function isQuestionItem(item: ToolItem): boolean {
	return item.name === ASK_USER_TOOL;
}

type AnswerView = { kind: "answer"; text: string } | { kind: "status"; text: string; muted: boolean };

function answerView(item: ToolItem, t: (key: string) => string): AnswerView {
	if (item.status === "running" || item.status === "retry") {
		return { kind: "status", text: t("questions.waiting"), muted: true };
	}
	if (item.status === "error") return { kind: "status", text: item.error || "", muted: false };
	if (item.status === "cancelled") return { kind: "status", text: t("questions.cancelled"), muted: true };
	const result = resultRecord(item);
	switch (str(result?.status)) {
		case "chose":
		case "answered":
			return { kind: "answer", text: str(result?.answer) };
		case "timed_out":
			return { kind: "status", text: t("questions.timedOut"), muted: true };
		default:
			return { kind: "status", text: t("questions.cancelled"), muted: true };
	}
}

export function QuestionAnswerEntry({ item }: { item: ToolItem }) {
	const { t } = useTranslation("chat");
	const answer = answerView(item, t);
	return (
		<div
			className="msg question-entry"
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-status={item.status}
			data-testid="question-entry"
		>
			<div className="question-entry-row">
				<span className="question-entry-label">{t("questions.transcriptQuestion")}</span>
				<span className="question-entry-text">{arg(item, "question")}</span>
			</div>
			<div className="question-entry-row">
				<span className="question-entry-label">{t("questions.transcriptAnswer")}</span>
				{answer.kind === "answer" ? (
					<span className="question-entry-text question-entry-answer">{answer.text}</span>
				) : (
					<span className={`question-entry-text${answer.muted ? " question-entry-muted" : " text-state-error"}`}>
						{answer.text}
					</span>
				)}
			</div>
		</div>
	);
}
