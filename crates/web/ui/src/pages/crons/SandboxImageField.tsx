import type { VNode } from "preact";
import { ComboboxField } from "../../components/ui/Combobox";
import { t } from "../../i18n";
import { sandboxImages } from "./cron-store";

interface SandboxImageFieldProps {
	value: string;
	onChange: (tag: string) => void;
}

export function SandboxImageField({ value, onChange }: SandboxImageFieldProps): VNode {
	return (
		<ComboboxField
			label={t("crons:heartbeat.sandboxImageLabel")}
			options={sandboxImages.value.map((image) => ({ value: image.tag, label: image.tag }))}
			value={value}
			onChange={onChange}
			emptyLabel={t("crons:heartbeat.sandboxImagePlaceholder")}
			search={t("crons:heartbeat.sandboxSearchPlaceholder")}
		/>
	);
}
