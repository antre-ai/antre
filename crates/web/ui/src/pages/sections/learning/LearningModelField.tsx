import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { ComboboxField } from "../../../components/ui/Combobox";
import { type ComboboxOption, matchOptions } from "../../../components/ui/combobox-options";
import { useTranslation } from "../../../i18n";
import { modelStore } from "../../../stores/model-store";

interface LearningModelFieldProps {
	/** Empty for the automatic choice. */
	value: string;
	disabled: boolean;
	onChange: (id: string) => void;
}

/** The model of the reviews: one of the list, or the id of any other that the registry knows. */
export function LearningModelField({ value, disabled, onChange }: LearningModelFieldProps): VNode {
	const { t } = useTranslation("learning");
	const [query, setQuery] = useState("");
	const listed: ComboboxOption[] = modelStore.models.value.map(({ id, displayName, provider }) => ({
		value: id,
		label: displayName || id,
		meta: provider,
	}));
	const isListed = (id: string) => listed.some((option) => option.value === id);
	if (value && !isListed(value)) listed.unshift({ value, label: value });
	const typed = query.trim();
	const options = matchOptions(listed, typed);
	if (typed && !isListed(typed)) options.push({ value: typed, label: t("settings.useModel", { model: typed }) });
	return (
		<ComboboxField
			id="learning-model"
			label={t("settings.model")}
			hint={t("settings.modelHelp")}
			emptyLabel={t("settings.modelAutomatic")}
			search={t("settings.modelSearch")}
			onSearch={setQuery}
			options={options}
			value={value}
			disabled={disabled}
			onChange={onChange}
		/>
	);
}
