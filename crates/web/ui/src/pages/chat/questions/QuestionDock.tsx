// ── Questions waiting in the active session ─────────────────
//
// Docked above the composer like approvals. An agent question offers its
// options as buttons (keys 1–9 pick one when nothing is being typed) and a
// text field when it takes a free answer; an MCP elicitation shows its form.
// Esc cancels the first question when no text is being typed.

import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions, Card } from "../../../components/ui/Card";
import { FormMessage } from "../../../components/ui/Notice";
import { Textarea } from "../../../components/ui/Textarea";
import { useTranslation } from "../../../i18n";
import { answerQuestion, type PendingQuestion, questionsForSession } from "../../../stores/question-store";
import { sessionStore } from "../../../stores/session-store";
import type { AskQuestion, QuestionReply } from "../../../types/questions";
import { keepFocusAfter } from "../keep-focus-after";
import { canRefuseFrom } from "../key-target";
import { TimeLeft } from "../TimeLeft";
import { useNow } from "../use-now";
import { ElicitationCard } from "./ElicitationCard";
import { isAnswerStarted, useStartedAnswer } from "./started";

const MAX_OPTION_KEYS = 9;

function answer(id: string, reply: QuestionReply): void {
	void keepFocusAfter(() => answerQuestion(id, reply));
}

interface AskCardProps {
	pending: PendingQuestion;
	question: AskQuestion;
	expired: boolean;
	now: number;
	primary: boolean;
}

function AskCard({ pending, question, expired, now, primary }: AskCardProps) {
	const { t } = useTranslation("chat");
	const [text, setText] = useState("");
	const disabled = pending.submitting || expired;
	useStartedAnswer(question.id, text.trim() !== "");
	const sendText = () => {
		if (disabled || !text.trim()) return;
		answer(question.id, { type: "text", text });
	};
	const cancel = () => answer(question.id, { type: "cancel" });
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.isComposing) return;
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			sendText();
		} else if (e.key === "Escape" && !text.trim()) {
			e.preventDefault();
			e.stopPropagation();
			cancel();
		}
	};
	return (
		<Card
			active
			docked
			title={t("questions.fromAgent")}
			data-question-id={question.id}
			aria-label={t("questions.region")}
			footer={
				<>
					{pending.error ? <FormMessage error={pending.error} /> : null}
					<TimeLeft expiresAtMs={question.expiresAtMs} now={now} />
					<Button
						disabled={disabled}
						title={primary ? t("questions.cancelKey") : t("questions.cancel")}
						onClick={cancel}
					>
						{t("questions.cancel")}
					</Button>
					{question.allowFreeText ? (
						<Button
							variant="primary"
							disabled={disabled || !text.trim()}
							title={t("questions.sendKey")}
							onClick={sendText}
						>
							{t("questions.send")}
						</Button>
					) : null}
				</>
			}
		>
			<div className="whitespace-pre-wrap">{question.question}</div>
			{question.options.length > 0 ? (
				<Actions>
					{question.options.map((option, index) => (
						<Button
							key={option}
							longLabel="wrap"
							disabled={disabled}
							title={
								primary && index < MAX_OPTION_KEYS
									? t("questions.optionKey", { label: option, key: index + 1 })
									: option
							}
							onClick={() => answer(question.id, { type: "choice", index })}
						>
							{option}
						</Button>
					))}
				</Actions>
			) : null}
			{question.allowFreeText ? (
				<Textarea
					rows={1}
					aria-label={t("questions.answerLabel")}
					placeholder={t("questions.answerPlaceholder")}
					value={text}
					disabled={disabled}
					onInput={setText}
					onKeyDown={onKeyDown}
				/>
			) : null}
		</Card>
	);
}

interface QuestionCardProps {
	pending: PendingQuestion;
	now: number;
	primary: boolean;
}

function QuestionCard({ pending, now, primary }: QuestionCardProps) {
	const { question } = pending;
	const expired = !!question.expiresAtMs && question.expiresAtMs <= now;
	const card = { pending, expired, now };
	return question.kind === "ask" ? (
		<AskCard {...card} question={question} primary={primary} />
	) : (
		<ElicitationCard {...card} question={question} />
	);
}

function isEditable(target: EventTarget | null): boolean {
	return (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		(target instanceof HTMLElement && target.isContentEditable)
	);
}

/** Keyboard shortcuts for the first pending question. Returns true when handled. */
export function handleQuestionShortcut(e: KeyboardEvent): boolean {
	if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.shiftKey) return false;
	const first = questionsForSession(sessionStore.activeSessionKey.value)[0];
	if (!first || first.submitting) return false;
	if (e.key === "Escape") {
		if (!canRefuseFrom(e.target)) return false;
		e.preventDefault();
		e.stopPropagation();
		if (!isAnswerStarted(first.question.id)) answer(first.question.id, { type: "cancel" });
		return true;
	}
	if (first.question.kind !== "ask" || isEditable(e.target)) return false;
	const index = Number(e.key) - 1;
	if (!Number.isInteger(index) || index < 0 || index >= Math.min(first.question.options.length, MAX_OPTION_KEYS)) {
		return false;
	}
	e.preventDefault();
	e.stopPropagation();
	answer(first.question.id, { type: "choice", index });
	return true;
}

export function QuestionDock() {
	const questions = questionsForSession(sessionStore.activeSessionKey.value);
	const now = useNow(questions.length > 0);
	if (questions.length === 0) return null;
	return (
		<div className="composer-dock" aria-live="polite">
			{questions.map((pending, index) => (
				<QuestionCard key={pending.question.id} pending={pending} now={now} primary={index === 0} />
			))}
		</div>
	);
}
