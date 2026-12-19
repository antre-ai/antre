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
import type { AskQuestion } from "../../../types/questions";
import { useNow } from "../use-now";
import { ElicitationCard } from "./ElicitationCard";

const MAX_OPTION_KEYS = 9;

function formatLeft(ms: number): string {
	const seconds = Math.max(0, Math.ceil(ms / 1000));
	const minutes = Math.floor(seconds / 60);
	return minutes > 0 ? `${minutes}:${String(seconds % 60).padStart(2, "0")}` : `${seconds}s`;
}

interface AskCardProps {
	pending: PendingQuestion;
	question: AskQuestion;
	expired: boolean;
	countdown: string;
	primary: boolean;
}

function AskCard({ pending, question, expired, countdown, primary }: AskCardProps) {
	const { t } = useTranslation("chat");
	const [text, setText] = useState("");
	const disabled = pending.submitting || expired;
	const sendText = () => {
		if (disabled || !text.trim()) return;
		void answerQuestion(question.id, { type: "text", text });
	};
	const cancel = () => void answerQuestion(question.id, { type: "cancel" });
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
			title={t("questions.fromAgent")}
			data-question-id={question.id}
			aria-label={t("questions.region")}
			footer={
				<>
					<span className="approval-countdown">{countdown}</span>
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
							onClick={() => void answerQuestion(question.id, { type: "choice", index })}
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
			{pending.error ? <FormMessage error={pending.error} /> : null}
		</Card>
	);
}

interface QuestionCardProps {
	pending: PendingQuestion;
	now: number;
	primary: boolean;
}

function QuestionCard({ pending, now, primary }: QuestionCardProps) {
	const { t } = useTranslation("chat");
	const { question } = pending;
	const left = question.expiresAtMs ? question.expiresAtMs - now : null;
	const expired = left !== null && left <= 0;
	const countdown =
		left === null ? "" : expired ? t("questions.expired") : t("questions.timeLeft", { time: formatLeft(left) });
	const card = { pending, expired, countdown };
	return question.kind === "ask" ? (
		<AskCard {...card} question={question} primary={primary} />
	) : (
		<ElicitationCard {...card} question={question} />
	);
}

function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		return target.value.trim().length > 0;
	}
	return target.isContentEditable;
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
		if (isTypingTarget(e.target)) return false;
		e.preventDefault();
		e.stopPropagation();
		void answerQuestion(first.question.id, { type: "cancel" });
		return true;
	}
	if (first.question.kind !== "ask" || isEditable(e.target)) return false;
	const index = Number(e.key) - 1;
	if (!Number.isInteger(index) || index < 0 || index >= Math.min(first.question.options.length, MAX_OPTION_KEYS)) {
		return false;
	}
	e.preventDefault();
	e.stopPropagation();
	void answerQuestion(first.question.id, { type: "choice", index });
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
