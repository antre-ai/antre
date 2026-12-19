import type { ComponentChildren, VNode } from "preact";
import { t } from "../i18n";
import { ComboboxField } from "./ui/Combobox";

export interface SelectableModel {
	id: string;
	displayName?: string;
	provider?: string;
}

interface ModelSelectProps {
	label: string;
	hint?: ComponentChildren;
	/** The first one is the default. */
	models: ReadonlyArray<SelectableModel>;
	/** A model's id; empty is the default one. */
	value: string;
	onChange: (id: string) => void;
}

/** The field that picks a model in a form. The chat has its own picker, with more about each model. */
export function ModelSelect({ label, hint, models, value, onChange }: ModelSelectProps): VNode {
	const [first] = models;
	return (
		<ComboboxField
			label={label}
			hint={hint}
			value={value}
			onChange={onChange}
			emptyLabel={
				first
					? t("common:labels.defaultModel", { model: first.displayName || first.id })
					: t("common:labels.serverDefaultModel")
			}
			search={t("common:labels.searchModels")}
			options={models.map((model) => ({
				value: model.id,
				label: model.displayName || model.id,
				meta: model.provider,
			}))}
		/>
	);
}
