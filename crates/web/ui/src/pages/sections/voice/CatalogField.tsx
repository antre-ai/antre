import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { ComboboxField, type ComboboxOption } from "../../../components/ui/Combobox";
import { matchOptions } from "../../../components/ui/combobox-options";
import { t } from "../../../i18n";
import type { CatalogEntry } from "./types";

interface CatalogFieldProps {
	label: string;
	hint: string;
	placeholder: string;
	searchLabel: string;
	entries: CatalogEntry[];
	/** Under the list: that it is loading, or why it is empty. */
	status: string | null;
	value: string;
	onChange: (id: string) => void;
}

function optionsOf(entries: CatalogEntry[], value: string, query: string): ComboboxOption[] {
	const listed: ComboboxOption[] = entries.map(({ id, name }) => ({ value: id, label: name, description: id }));
	const has = (id: string): boolean => listed.some((option) => option.value === id);
	if (value && !has(value)) listed.unshift({ value, label: value });
	const typed = query.trim();
	const options = matchOptions(listed, query);
	if (typed && !has(typed)) options.push({ value: typed, label: t("settings:voice.useTyped", { value: typed }) });
	return options;
}

/** Something of the user's account, by its name. The search also takes an id that the account does not list. */
export function CatalogField({ entries, value, searchLabel, status, ...field }: CatalogFieldProps): VNode {
	const [query, setQuery] = useState("");
	return (
		<ComboboxField
			{...field}
			value={value}
			options={optionsOf(entries, value, query)}
			search={searchLabel}
			onSearch={setQuery}
			status={status}
		/>
	);
}
