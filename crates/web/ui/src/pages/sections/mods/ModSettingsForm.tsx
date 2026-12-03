// ── Mod settings page ────────────────────────────────────────
//
// A typed form drawn from the fields the mod declares; the mod reads the
// values with `host.setting-get`.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { CheckboxField, SelectField, TextAreaField, TextField } from "../../../components/forms";
import { t } from "../../../i18n";
import type { SettingField } from "../../../mods/types";
import { getSettings, saveSettings } from "./api";

interface ModSettingsFormProps {
	modId: string;
	modName: string;
}

function FieldInput({
	field,
	value,
	onChange,
}: {
	field: SettingField;
	value: unknown;
	onChange: (value: unknown) => void;
}): VNode {
	const id = `mod-setting-${field.key}`;
	const help = field.description || undefined;
	switch (field.type) {
		case "boolean":
			return <CheckboxField id={id} label={field.label} checked={Boolean(value)} help={help} onChange={onChange} />;
		case "select":
			return (
				<SelectField
					id={id}
					label={field.label}
					value={typeof value === "string" ? value : ""}
					options={field.options}
					help={help}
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
					help={help}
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
					help={help}
					onInput={onChange}
				/>
			) : (
				<TextField
					id={id}
					label={field.label}
					value={typeof value === "string" ? value : ""}
					placeholder={field.placeholder ?? undefined}
					help={help}
					onInput={onChange}
				/>
			);
	}
}

export function ModSettingsForm({ modId, modName }: ModSettingsFormProps): VNode {
	const [fields, setFields] = useState<SettingField[]>([]);
	const [values, setValues] = useState<Record<string, unknown>>({});
	const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		void getSettings(modId).then((result) => {
			if (result.value) {
				setFields(result.value.fields);
				setValues(result.value.values);
			} else {
				setStatus({ kind: "error", text: result.error ?? "" });
			}
		});
	}, [modId]);

	const save = async () => {
		setBusy(true);
		const result = await saveSettings(modId, values);
		setBusy(false);
		if (result.value) {
			setValues(result.value.values);
			setStatus({ kind: "ok", text: t("mods:settingsSaved") });
		} else {
			setStatus({ kind: "error", text: result.error ?? "" });
		}
	};

	return (
		<form
			className="mod-settings an-card an-card__pad flex flex-col gap-1"
			aria-label={t("mods:settingsOf", { mod: modName })}
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<span className="font-display text-ink-strong mb-2">{t("mods:settingsOf", { mod: modName })}</span>
			{fields.map((field) => (
				<FieldInput
					key={field.key}
					field={field}
					value={values[field.key]}
					onChange={(value) => setValues({ ...values, [field.key]: value })}
				/>
			))}
			<div className="flex items-center gap-3">
				<button type="submit" className="an-btn an-btn--sm an-btn--primary" disabled={busy}>
					{t("common:actions.save")}
				</button>
				{status ? (
					<span
						role={status.kind === "error" ? "alert" : "status"}
						className={`text-xs ${status.kind === "error" ? "text-[var(--error)]" : "text-[var(--muted)]"}`}
					>
						{status.text}
					</span>
				) : null}
			</div>
		</form>
	);
}
