// ── Mod settings page ────────────────────────────────────────
//
// A typed form drawn from the fields the mod declares; the mod reads the
// values with `host.setting-get`.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Actions } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { TextField } from "../../../components/ui/Input";
import { FormMessage } from "../../../components/ui/Notice";
import { SaveButton, useSaveState } from "../../../components/ui/SaveButton";
import { SelectField } from "../../../components/ui/Select";
import { Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { t } from "../../../i18n";
import type { SettingField } from "../../../mods/types";
import { getSettings, saveSettings } from "./api";

interface ModSettingsFormProps {
	modId: string;
	modName: string;
}

function FieldInput({
	id,
	field,
	value,
	onChange,
}: {
	id: string;
	field: SettingField;
	value: unknown;
	onChange: (value: unknown) => void;
}): VNode {
	const hint = field.description || undefined;
	switch (field.type) {
		case "boolean":
			return <Checkbox id={id} label={field.label} hint={hint} checked={Boolean(value)} onChange={onChange} />;
		case "select":
			return (
				<SelectField
					id={id}
					label={field.label}
					value={typeof value === "string" ? value : ""}
					options={field.options}
					hint={hint}
					onChange={onChange}
				/>
			);
		case "number":
			return (
				<TextField
					id={id}
					label={field.label}
					type="number"
					value={typeof value === "number" ? String(value) : ""}
					hint={hint}
					onInput={(text) => onChange(text === "" ? null : Number(text))}
				/>
			);
		case "string":
			return field.multiline ? (
				<TextAreaField
					id={id}
					label={field.label}
					value={typeof value === "string" ? value : ""}
					placeholder={field.placeholder ?? undefined}
					hint={hint}
					onInput={onChange}
				/>
			) : (
				<TextField
					id={id}
					label={field.label}
					value={typeof value === "string" ? value : ""}
					placeholder={field.placeholder ?? undefined}
					hint={hint}
					onInput={onChange}
				/>
			);
	}
}

export function ModSettingsForm({ modId, modName }: ModSettingsFormProps): VNode {
	const [fields, setFields] = useState<SettingField[] | null>(null);
	const [values, setValues] = useState<Record<string, unknown>>({});
	const state = useSaveState(t("mods:settingsOf", { mod: modName }));

	useEffect(() => {
		let left = false;
		void getSettings(modId).then((result) => {
			if (left) return;
			if (result.value) {
				setFields(result.value.fields);
				setValues(result.value.values);
			} else {
				state.setError(result.error ?? "");
			}
		});
		return () => {
			left = true;
		};
	}, [modId]);

	const save = async () => {
		state.setSaving(true);
		state.setError(null);
		const result = await saveSettings(modId, values);
		state.setSaving(false);
		if (result.value) {
			setValues(result.value.values);
			state.flashSaved();
		} else {
			state.setError(result.error ?? "");
		}
	};

	return (
		<form
			className="flex flex-col gap-4"
			aria-label={t("mods:settingsOf", { mod: modName })}
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<div className="font-display text-label text-ink-strong">{t("mods:settingsOf", { mod: modName })}</div>
			{fields === null && state.error === null ? <Loading /> : null}
			{fields?.map((field) => (
				<FieldInput
					key={field.key}
					id={`mod-setting-${modId}-${field.key}`}
					field={field}
					value={values[field.key]}
					onChange={(value) => setValues({ ...values, [field.key]: value })}
				/>
			))}
			<Actions>
				{fields ? <SaveButton type="submit" saving={state.saving} saved={state.saved} /> : null}
				<FormMessage error={state.error} />
			</Actions>
		</form>
	);
}
