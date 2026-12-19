// What the setup window shows: one dialog, whose content changes at each step.
// A step keeps its data in signals of its own, so a late answer only reaches a
// step that is no longer drawn.

import { signal } from "@preact/signals";
import type { VNode } from "preact";

export interface SetupStep {
	title: () => string;
	content: () => VNode;
	/** The main button, at the end of the foot. */
	action?: () => VNode;
	onSubmit?: () => void;
	/** Goes to the step before. */
	onBack?: () => void;
	/** Runs once the step is replaced or the window closed: stops what it was waiting for. */
	onLeave?: () => void;
}

export const setupStep = signal<SetupStep | null>(null);

function replaceStep(next: SetupStep | null): void {
	const left = setupStep.peek();
	setupStep.value = next;
	left?.onLeave?.();
}

export function showStep(step: SetupStep): void {
	replaceStep(step);
}

export function closeProviderSetup(): void {
	replaceStep(null);
}

export function isShown(step: SetupStep): boolean {
	return setupStep.peek() === step;
}

/** Puts the cursor in the first field that says what is wrong with it, once it is drawn. */
export function focusFieldAtFault(): void {
	requestAnimationFrame(() => {
		document.querySelector<HTMLElement>('[role="dialog"] [aria-invalid="true"]')?.focus();
	});
}
