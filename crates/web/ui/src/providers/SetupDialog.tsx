import type { VNode } from "preact";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { useTranslation } from "../i18n";
import { closeProviderSetup, setupStep } from "./setup";

/** The window that adds a provider, or signs in to one again. */
export function ProviderSetupDialog(): VNode | null {
	const { t } = useTranslation("common");
	const step = setupStep.value;
	if (!step) return null;
	return (
		<Dialog
			open
			step={step}
			onClose={closeProviderSetup}
			title={step.title()}
			onSubmit={step.onSubmit}
			footerStart={
				step.onBack ? (
					<Button onClick={step.onBack}>
						{step.onBack === closeProviderSetup ? t("actions.cancel") : t("actions.back")}
					</Button>
				) : undefined
			}
			footer={step.action?.()}
			data-testid="provider-setup"
		>
			{step.content()}
		</Dialog>
	);
}
