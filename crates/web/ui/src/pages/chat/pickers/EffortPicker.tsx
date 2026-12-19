// ── Reasoning effort of the session ──────────────────────────

import { effect } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { Combobox } from "../../../components/ui/Combobox";
import { useTranslation } from "../../../i18n";
import {
	canChooseEffort,
	dropUnsupportedEffort,
	EFFORT_VALUES,
	effortChoiceBlocked,
	effortLabel,
	selectEffort,
} from "../../../reasoning-toggle";
import { modelStore } from "../../../stores/model-store";

export function EffortPicker(): VNode | null {
	const { t } = useTranslation("chat");
	// `useSignalEffect` waits for the next frame: a model without effort would keep the old one until then.
	useEffect(() => effect(dropUnsupportedEffort), []);
	if (!canChooseEffort()) return null;
	// The chip of a picker takes a tooltip, which its type does not say.
	const tip = { title: t("reasoningTooltip") };
	return (
		<Combobox
			id="reasoningComboBtn"
			chip="default"
			icon="brain"
			aria-label={t("reasoningTooltip")}
			{...tip}
			value={modelStore.reasoningEffort.value}
			emptyLabel={effortLabel("")}
			options={EFFORT_VALUES.filter(Boolean).map((value) => ({ value, label: effortLabel(value) }))}
			disabled={effortChoiceBlocked()}
			onChange={selectEffort}
		/>
	);
}
