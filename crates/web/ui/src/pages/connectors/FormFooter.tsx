import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { FormMessage } from "../../components/ui/Notice";
import { SaveButton } from "../../components/ui/SaveButton";
import { useTranslation } from "../../i18n";

interface FormFooterProps {
	error: string | null;
	saving: boolean;
	/** Why the form cannot be saved yet. */
	disabledReason?: string;
	saveLabel: string;
	onCancel: () => void;
}

/** The foot of the dialogs of this page: what went wrong stays in sight, whatever part of the form is. */
export function FormFooter({ error, saving, disabledReason, saveLabel, onCancel }: FormFooterProps): VNode {
	const { t } = useTranslation("connectors");
	return (
		<>
			<FormMessage error={error} className="min-w-0 flex-1 basis-40 max-md:order-last max-md:basis-auto" />
			<Button onClick={onCancel}>{t("cancel")}</Button>
			<SaveButton type="submit" saving={saving} disabledReason={disabledReason} label={saveLabel} />
		</>
	);
}
