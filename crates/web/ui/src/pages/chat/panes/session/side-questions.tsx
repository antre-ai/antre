// ── Side questions (/btw) ───────────────────────────────────
//
// `/btw` asks a quick question without tools and without touching the
// session history. Its answers collect in their own dock pane instead of
// interrupting the conversation.

import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { TextField } from "../../../../components/ui/Input";
import { Notice } from "../../../../components/ui/Notice";
import { Prose } from "../../../../components/ui/Prose";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { sendRpc } from "../../../../helpers";
import { t, useTranslation } from "../../../../i18n";
import { withReason } from "../../../../refusal";
import { Markdown } from "../../transcript/Markdown";

export const SIDE_QUESTIONS_PANE = "core/pane.btw";

interface SideQuestion {
	id: number;
	question: string;
	answer: string | null;
	error: string | null;
}

export const sideQuestions = signal<SideQuestion[]>([]);
let nextId = 0;

function update(id: number, patch: Partial<SideQuestion>): void {
	sideQuestions.value = sideQuestions.value.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
}

/** Ask `question`; the caller opens the pane. */
export async function askSideQuestion(question: string): Promise<void> {
	nextId += 1;
	const id = nextId;
	sideQuestions.value = [...sideQuestions.value, { id, question, answer: null, error: null }];
	const res = await sendRpc("chat.send_sync", { text: question, _ephemeral: true, _tool_policy: { deny: ["*"] } });
	if (!(res.ok && res.payload)) {
		update(id, { error: withReason(t("panes:btw.failed"), res.error) });
		return;
	}
	const payload = res.payload as string | { text?: string };
	const text = typeof payload === "string" ? payload : payload.text;
	update(id, { answer: String(text || t("panes:btw.empty")) });
}

function QuestionForm(): VNode {
	const { t: panesT } = useTranslation("panes");
	const question = useSignal("");
	const text = question.value.trim();
	return (
		<form
			className="side-questions-form"
			onSubmit={(event) => {
				event.preventDefault();
				if (!text) return;
				question.value = "";
				void askSideQuestion(text);
			}}
		>
			<TextField
				className="min-w-0 flex-1"
				label={panesT("btw.ask")}
				hideLabel
				enterkeyhint="send"
				placeholder={panesT("btw.ask")}
				value={question.value}
				onInput={(value) => {
					question.value = value;
				}}
			/>
			<Button type="submit" variant="primary" icon="send" disabled={!text}>
				{t("common:actions.send")}
			</Button>
		</form>
	);
}

function SideQuestionEntry({ entry }: { entry: SideQuestion }): VNode {
	const { t: panesT } = useTranslation("panes");
	const ref = useRef<HTMLDivElement>(null);
	const settled = entry.answer !== null || entry.error !== null;
	useEffect(() => {
		ref.current?.scrollIntoView({ block: "nearest" });
	}, [settled]);
	return (
		<div ref={ref} className="side-question">
			<p className="side-question-ask">{entry.question}</p>
			{entry.error ? (
				<Notice tone="error" compact>
					{entry.error}
				</Notice>
			) : entry.answer === null ? (
				<Loading label={panesT("btw.thinking")} />
			) : (
				<Prose size="sm">
					<Markdown text={entry.answer} />
				</Prose>
			)}
		</div>
	);
}

export function SideQuestionsPane(): VNode {
	const { t: panesT } = useTranslation("panes");
	const entries = sideQuestions.value;
	return (
		<div className="side-questions-pane">
			<div className="side-questions">
				{entries.length === 0 ? (
					<EmptyState icon="chat" title={panesT("btw.none")}>
						{panesT("btw.hint")}
					</EmptyState>
				) : (
					entries.map((entry) => <SideQuestionEntry key={entry.id} entry={entry} />)
				)}
			</div>
			<QuestionForm />
		</div>
	);
}
