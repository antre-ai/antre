import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { t } from "../i18n";
import { closeProviderSetup, showStep } from "./setup";

interface Outcome {
	title: string;
	message: string;
	/** Something to know although it worked. */
	hint?: string;
}

/** Says that the setup is done, until the window is closed. */
export function showOutcome({ title, message, hint }: Outcome): void {
	showStep({
		title: () => title,
		content: () => (
			<Notice tone="ok" live="alert" title={message}>
				{hint}
			</Notice>
		),
		action: () => (
			<Button type="submit" variant="primary">
				{t("providers:modal.done")}
			</Button>
		),
		onSubmit: closeProviderSetup,
	});
}

/** Says why the setup stopped, with the way back when there is one. */
export function showFailure({ title, message }: Outcome, onBack?: () => void): void {
	showStep({ title: () => title, content: () => <Notice tone="error">{message}</Notice>, onBack });
}
