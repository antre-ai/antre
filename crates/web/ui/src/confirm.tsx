// The one question dialog of a page: `confirmAction` asks, `ConfirmHost` draws.

import { signal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { ConfirmDialog } from "./components/ui/Dialog";

export interface Question {
	/** The question, with the name of the thing: "Delete the key “ci-runner”?" */
	title: string;
	/** What is lost, or what happens. */
	text?: ComponentChildren;
	/** The verb of the title: "Delete the key". Never "OK" or "Confirm". */
	confirmLabel: string;
	/** When "Cancel" does not say what happens to the thing: "Keep the existing files". */
	cancelLabel?: string;
	/** `danger` for what destroys data or cannot be undone. */
	tone?: "primary" | "danger";
	/** The label of a second way to go ahead. */
	alternative?: string;
	/** Answers no once aborted: for what asks after a request or in a loop, and can outlive its page. */
	signal?: AbortSignal;
}

/** Null when cancelled, so `if (!(await confirmAction(…))) return;` is enough without an `alternative`. */
export type Answer = "confirm" | "alternative" | null;

interface AskedQuestion extends Question {
	id: number;
	resolve: (answer: Answer) => void;
}

const asked = signal<AskedQuestion[]>([]);
let lastId = 0;

function settle(question: AskedQuestion, answer: Answer): void {
	if (!asked.value.includes(question)) return;
	asked.value = asked.value.filter((other) => other !== question);
	question.resolve(answer);
}

/** Asks before what cannot be undone. Questions asked together are shown one after the other. */
export function confirmAction(question: Question): Promise<Answer> {
	const { signal: stop } = question;
	if (stop?.aborted) return Promise.resolve(null);
	return new Promise((resolve) => {
		const added: AskedQuestion = { ...question, id: ++lastId, resolve };
		asked.value = [...asked.value, added];
		stop?.addEventListener("abort", () => settle(added, null), { once: true });
	});
}

/** For the router: the page that asked is gone. */
export function cancelQuestions(): void {
	for (const question of asked.value) settle(question, null);
}

export function ConfirmHost(): VNode | null {
	const question = asked.value[0];
	if (!question) return null;
	const answer = (value: Answer): void => settle(question, value);
	return (
		<ConfirmDialog
			key={question.id}
			open
			title={question.title}
			confirmLabel={question.confirmLabel}
			cancelLabel={question.cancelLabel}
			danger={question.tone === "danger"}
			alternative={
				question.alternative ? { label: question.alternative, onSelect: () => answer("alternative") } : undefined
			}
			onConfirm={() => answer("confirm")}
			onCancel={() => answer(null)}
		>
			{question.text}
		</ConfirmDialog>
	);
}
