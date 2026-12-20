// ── Side questions (/btw) ───────────────────────────────────
//
// `/btw` asks a quick question without tools and without touching the
// session history. Its answers collect in their own dock pane instead of
// interrupting the conversation.

import { signal } from "@preact/signals";
import { Button } from "../../../../components/ui/Button";
import { Notice } from "../../../../components/ui/Notice";
import { Prose } from "../../../../components/ui/Prose";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { sendRpc } from "../../../../helpers";
import { t, useTranslation } from "../../../../i18n";
import { withReason } from "../../../../refusal";
import { Markdown } from "../../transcript/Markdown";
import { startCommand } from "../composer";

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

export function SideQuestionsPane() {
	const { t: panesT } = useTranslation("panes");
	const entries = sideQuestions.value;
	if (entries.length === 0) {
		return (
			<EmptyState
				icon="chat"
				title={panesT("btw.none")}
				action={
					<Button size="sm" variant="primary" onClick={() => startCommand("/btw")}>
						{panesT("btw.ask")}
					</Button>
				}
			>
				{panesT("btw.hint")}
			</EmptyState>
		);
	}
	return (
		<div className="side-questions">
			{entries.map((entry) => (
				<div key={entry.id} className="side-question">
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
			))}
		</div>
	);
}
