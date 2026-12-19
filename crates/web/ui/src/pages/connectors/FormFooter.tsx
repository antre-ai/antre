import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { SaveButton } from "../../components/ui/SaveButton";
import { useTranslation } from "../../i18n";

interface FormFooterProps {
	saving: boolean;
	/** Why the form cannot be saved yet. */
	disabledReason?: string;
	saveLabel: string;
	onCancel: () => void;
}

/** The buttons of the dialogs of this page. */
export function FormFooter({ saving, disabledReason, saveLabel, onCancel }: FormFooterProps): VNode {
	const { t } = useTranslation("connectors");
	return (
		<>
			<Button onClick={onCancel}>{t("cancel")}</Button>
			<SaveButton type="submit" saving={saving} disabledReason={disabledReason} label={saveLabel} />
		</>
	);
}
