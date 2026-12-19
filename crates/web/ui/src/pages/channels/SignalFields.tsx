import type { Signal } from "@preact/signals";
import type { VNode } from "preact";
import { t } from "../../i18n";
import { ChoiceField } from "./ChannelFields";

interface SignalGroupPolicyFieldProps {
	policy: Signal<string>;
}

export function SignalGroupPolicyField({ policy }: SignalGroupPolicyFieldProps): VNode {
	return (
		<ChoiceField
			label={t("channels:signal.groupPolicy")}
			data-field="groupPolicy"
			choice={policy}
			options={[
				{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
				{ value: "allowlist", label: t("channels:form.dmPolicyAllowlist") },
				{ value: "open", label: t("channels:signal.groupOpen") },
			]}
		/>
	);
}
