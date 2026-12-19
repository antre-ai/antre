import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { openDialog } from "../ChannelsPage";
import { ChannelDialog } from "./ChannelDialog";
import { AdvancedConfigPatchField } from "./ChannelFields";
import type { ChannelForm } from "./channel-form";

interface ConnectDialogProps {
	type: string;
	title: string;
	form: ChannelForm;
	/** Where the button does not say the title. */
	submitLabel?: string;
	/** Something else than the answer of the server is awaited. */
	waiting?: boolean;
	onSubmit: () => void;
	onClose?: () => void;
	children: ComponentChildren;
}

/** The dialog that connects a channel of a service. */
export function ConnectDialog({
	type,
	title,
	form,
	submitLabel = title,
	waiting = false,
	onSubmit,
	onClose,
	children,
}: ConnectDialogProps): VNode {
	const saving = form.saving.value;
	return (
		<ChannelDialog
			open={openDialog.value === type}
			onClose={() => {
				openDialog.value = null;
				onClose?.();
			}}
			title={title}
			submitLabel={saving ? t("common:status.connecting") : submitLabel}
			busy={saving || waiting}
			errors={form.errors}
			onSubmit={onSubmit}
		>
			{children}
			<AdvancedConfigPatchField patch={form.advanced} />
		</ChannelDialog>
	);
}
