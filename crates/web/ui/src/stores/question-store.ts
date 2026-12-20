// ── Web question store (signal-based) ───────────────────────
//
// Agent questions (`ask_user`) and MCP elicitation forms waiting for an
// answer. The server announces one with `questions.requested` and its end,
// whatever caused it (an answer here or in a chat channel, the run stopping,
// a timeout), with `questions.resolved`.

import { signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { withReason } from "../refusal";
import type { QuestionReply, QuestionResolvedPayload, WebQuestion } from "../types/questions";

export interface PendingQuestion {
	question: WebQuestion;
	/** Set while an answer RPC is in flight. */
	submitting: boolean;
	error: string | null;
}

export const pendingQuestions = signal<PendingQuestion[]>([]);

function isWebQuestion(value: unknown): value is WebQuestion {
	if (!value || typeof value !== "object") return false;
	const candidate = value as Partial<WebQuestion>;
	return typeof candidate.id === "string" && (candidate.kind === "ask" || candidate.kind === "elicitation");
}

/** Questions shown in `sessionKey`: its own, then those outside any session. */
export function questionsForSession(sessionKey: string): PendingQuestion[] {
	return pendingQuestions.value.filter((p) => !p.question.sessionKey || p.question.sessionKey === sessionKey);
}

/** Whether the run of `sessionKey` waits for an answer. */
export function sessionHasPendingQuestion(sessionKey: string): boolean {
	return pendingQuestions.value.some((p) => p.question.sessionKey === sessionKey);
}

function patch(id: string, fields: Partial<PendingQuestion>): void {
	pendingQuestions.value = pendingQuestions.value.map((p) => (p.question.id === id ? { ...p, ...fields } : p));
}

function remove(id: string): void {
	pendingQuestions.value = pendingQuestions.value.filter((p) => p.question.id !== id);
}

function fresh(question: WebQuestion): PendingQuestion {
	return { question, submitting: false, error: null };
}

export function handleQuestionRequested(payload: unknown): void {
	if (!isWebQuestion(payload)) return;
	const rest = pendingQuestions.value.filter((p) => p.question.id !== payload.id);
	pendingQuestions.value = [...rest, fresh(payload)];
}

export function handleQuestionResolved(payload: QuestionResolvedPayload): void {
	if (!payload?.id) return;
	remove(payload.id);
}

/** Replace one session's questions with the `sessions.switch` snapshot. */
export function setSessionQuestions(sessionKey: string, questions: unknown): void {
	if (!Array.isArray(questions)) return;
	const incoming = questions.filter(isWebQuestion);
	const kept = pendingQuestions.value.filter(
		(p) =>
			p.question.sessionKey && p.question.sessionKey !== sessionKey && !incoming.some((q) => q.id === p.question.id),
	);
	const previous = new Map(pendingQuestions.value.map((p) => [p.question.id, p]));
	pendingQuestions.value = [
		...kept,
		...incoming.map((question) => {
			const known = previous.get(question.id);
			return known ? { ...known, question } : fresh(question);
		}),
	];
}

/** Replace the store with the server's pending list (after connect). */
export async function refreshPendingQuestions(): Promise<void> {
	const res = await sendRpc<{ questions?: unknown[] }>("questions.list", {});
	if (!res?.ok) return;
	pendingQuestions.value = (res.payload?.questions || []).filter(isWebQuestion).map(fresh);
}

export async function answerQuestion(id: string, reply: QuestionReply): Promise<boolean> {
	const pending = pendingQuestions.value.find((p) => p.question.id === id);
	if (!pending || pending.submitting) return false;
	patch(id, { submitting: true, error: null });
	const res = await sendRpc("questions.answer", { id, sessionKey: pending.question.sessionKey, reply });
	if (!res?.ok) {
		patch(id, {
			submitting: false,
			error: withReason(t("chat:questions.answerFailed"), res?.error),
		});
		return false;
	}
	remove(id);
	return true;
}
