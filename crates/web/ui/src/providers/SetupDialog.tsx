import type { VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { tabStops } from "../components/ui/focus-stops";
import { isTouch } from "../components/ui/viewport";
import { useTranslation } from "../i18n";
import { closeProviderSetup, type SetupStep, setupStep } from "./setup";

/** Same choice as a dialog that opens: the first control, but no text field on touch, where it brings the keyboard. */
function focusStep(content: HTMLElement): void {
	const dialog = content.closest<HTMLElement>('[role="dialog"]');
	const first = tabStops(content)[0] ?? dialog?.querySelector<HTMLElement>('button[type="submit"]');
	if (first && !(isTouch() && first.matches("input"))) first.focus();
	else dialog?.focus();
}

/** The window that adds a provider, or signs in to one again. */
export function ProviderSetupDialog(): VNode | null {
	const { t } = useTranslation("common");
	const content = useRef<HTMLDivElement>(null);
	const drawn = useRef<SetupStep | null>(null);
	const step = setupStep.value;

	useLayoutEffect(() => {
		const replaced = drawn.current !== null;
		drawn.current = step;
		if (replaced && content.current) focusStep(content.current);
	}, [step]);

	if (!step) return null;
	return (
		<Dialog
			open
			onClose={closeProviderSetup}
			title={step.title()}
			onSubmit={step.onSubmit}
			footerStart={step.onBack ? <Button onClick={step.onBack}>{t("actions.back")}</Button> : undefined}
			footer={step.action?.()}
			data-testid="provider-setup"
		>
			<div ref={content} className="contents">
				{step.content()}
			</div>
		</Dialog>
	);
}
