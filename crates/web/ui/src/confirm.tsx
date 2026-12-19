// The one question dialog of a page: `confirmAction` asks, `ConfirmHost` draws.

import { signal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { useEffect } from "preact/hooks";
import { ConfirmDialog } from "./components/ui/Dialog";

export interface Question {
	/** The question, with the name of the thing: "Delete the key “ci-runner”?" */
	title: string;
	/** What is lost, or what happens. */
	text?: ComponentChildren;
	/** The verb of the title: "Delete the key". Never "OK" or "Confirm". */
	confirmLabel: string;
	/** `danger` for what destroys data or cannot be undone. */
	tone?: "primary" | "danger";
	/** The label of a second way to go ahead. */
	alternative?: string;
}

/** Null when cancelled, so `if (!(await confirmAction(…))) return;` is enough without an `alternative`. */
export type Answer = "confirm" | "alternative" | null;

interface AskedQuestion extends Question {
	id: number;
	resolve: (answer: Answer) => void;
}

const asked = signal<AskedQuestion[]>([]);
let lastId = 0;

/** Asks before what cannot be undone. Questions asked together are shown one after the other. */
export function confirmAction(question: Question): Promise<Answer> {
	return new Promise((resolve) => {
		asked.value = [...asked.value, { ...question, id: ++lastId, resolve }];
	});
}

function cancelAll(): void {
	const questions = asked.value;
	asked.value = [];
	for (const question of questions) question.resolve(null);
}

export function ConfirmHost(): VNode | null {
	// Going back leaves the page that asked.
	useEffect(() => {
		window.addEventListener("popstate", cancelAll);
		return () => window.removeEventListener("popstate", cancelAll);
	}, []);
	const question = asked.value[0];
	if (!question) return null;
	const answer = (value: Answer): void => {
		asked.value = asked.value.filter((other) => other !== question);
		question.resolve(value);
	};
	return (
		<ConfirmDialog
			key={question.id}
			open
			title={question.title}
			confirmLabel={question.confirmLabel}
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
