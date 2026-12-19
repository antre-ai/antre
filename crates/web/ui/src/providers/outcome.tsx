import { Notice } from "../components/ui/Notice";
import { closeProviderSetup, isShown, type SetupStep, showStep } from "./setup";

const READING_MS = 1500;
const LONG_READING_MS = 3500;

interface Outcome {
	title: string;
	message: string;
	/** Something to know although it worked. Leaves more time to read. */
	hint?: string;
}

/** Says that the setup is done, then closes the window, unless something else was opened meanwhile. */
export function showOutcome({ title, message, hint }: Outcome): void {
	const step: SetupStep = {
		title: () => title,
		content: () => (
			<Notice tone="ok" live="alert" title={message}>
				{hint}
			</Notice>
		),
	};
	showStep(step);
	setTimeout(
		() => {
			if (isShown(step)) closeProviderSetup();
		},
		hint ? LONG_READING_MS : READING_MS,
	);
}

/** Says why the setup stopped, with the way back when there is one. */
export function showFailure({ title, message }: Outcome, onBack?: () => void): void {
	showStep({ title: () => title, content: () => <Notice tone="error">{message}</Notice>, onBack });
}
