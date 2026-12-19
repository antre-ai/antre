// Creates or edits a sub-agent: the role an agent gives to the work it delegates.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { Actions, PageHeader } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { Disclosure } from "../../components/ui/Disclosure";
import { EmojiField } from "../../components/ui/EmojiField";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { SaveButton } from "../../components/ui/SaveButton";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import { keepAccount } from "../../stores/account-store";
import { type AgentCompaction, AgentCompactionFields } from "./AgentCompactionFields";
import type { ConfigPreset, PresetFields } from "./agent-types";
import { presetText } from "./built-in-text";
import { PRESET_TOML_PLACEHOLDER, parseCsvList, toAgentId } from "./preset-toml";

interface PresetFormProps {
	/** Null for a new one. */
	preset: ConfigPreset | null;
	onSave: () => void;
	onCancel: () => void;
}

const ID_FIELD = "presetId";
const NAME_FIELD = "presetName";

export function PresetForm({ preset, onSave, onCancel }: PresetFormProps): VNode {
	const isEdit = !!preset;
	const [id, setId] = useState(preset?.id || "");
	const [name, setName] = useState(preset?.name || "");
	const [emoji, setEmoji] = useState(preset?.emoji || "");
	const [theme, setTheme] = useState(preset?.theme || "");
	const [description, setDescription] = useState(preset?.description || "");
	const [model, setModel] = useState(preset?.model || "");
	const [account, setAccount] = useState(preset?.account || "");
	const [compaction, setCompaction] = useState<AgentCompaction>({
		model: preset?.compaction_model || "",
		account: preset?.compaction_account || "",
		instructions: preset?.compaction_instructions || "",
	});
	const [systemPrompt, setSystemPrompt] = useState(preset?.system_prompt_suffix || "");
	const [toolsAllow, setToolsAllow] = useState(preset?.tools_allow?.join(", ") || "");
	const [toolsDeny, setToolsDeny] = useState(preset?.tools_deny?.join(", ") || "");
	const [delegateOnly, setDelegateOnly] = useState(preset?.delegate_only ?? false);
	const [advancedToml, setAdvancedToml] = useState("");
	const [advancedDirty, setAdvancedDirty] = useState(false);
	const [tomlError, setTomlError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [missing, setMissing] = useState<"id" | "name" | null>(null);

	useEffect(() => {
		if (!preset?.id) return;
		sendRpc("agents.preset.get", { id: preset.id }).then((res) => {
			if (!res?.ok) {
				setTomlError(t("agents:page.tomlFailed", { error: refusalReason(res?.error) }));
				return;
			}
			const payload = res.payload as { toml?: string; fields?: PresetFields };
			if (payload.toml) setAdvancedToml(payload.toml);
		});
	}, [preset?.id]);

	function ask(field: "id" | "name"): void {
		setMissing(field);
		document.getElementById(field === "id" ? ID_FIELD : NAME_FIELD)?.focus();
	}

	function onSubmit(event: Event): void {
		event.preventDefault();
		setError(null);
		const trimmedId = id.trim();
		if (!trimmedId) {
			ask("id");
			return;
		}
		if (!name.trim()) {
			ask("name");
			return;
		}
		setSaving(true);
		const method = isEdit ? "agents.preset.update" : "agents.preset.create";
		const params =
			advancedDirty && advancedToml.trim()
				? { id: trimmedId, toml: advancedToml }
				: {
						id: trimmedId,
						name,
						emoji,
						theme,
						description,
						model,
						account,
						compaction_model: compaction.model,
						compaction_account: compaction.account,
						compaction_instructions: compaction.instructions,
						system_prompt_suffix: systemPrompt,
						tools_allow: parseCsvList(toolsAllow),
						tools_deny: parseCsvList(toolsDeny),
						delegate_only: delegateOnly,
					};
		sendRpc(method, params).then((res) => {
			setSaving(false);
			if (!res?.ok) {
				setError(t("agents:page.saveSubAgentFailed", { error: refusalReason(res?.error) }));
				return;
			}
			onSave();
		});
	}

	return (
		<Page width="narrow">
			<PageHeader
				title={
					preset
						? t("agents:page.editTitle", { name: presetText(preset).name || preset.id })
						: t("agents:page.newSubAgent")
				}
				onBack={onCancel}
			/>
			<form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
				<TextField
					id={ID_FIELD}
					label={t("agents:page.idLabel")}
					hint={isEdit ? undefined : t("agents:page.idHint")}
					error={missing === "id" ? t("agents:page.idRequired") : undefined}
					required
					value={id}
					disabled={isEdit}
					onInput={(next) => {
						setId(toAgentId(next));
						setMissing(null);
					}}
					placeholder={t("agents:page.presetIdPlaceholder")}
					maxLength={80}
				/>
				<div className="flex items-start gap-3">
					<EmojiField label={t("agents:page.emoji")} value={emoji} onChange={setEmoji} className="flex-none" />
					<TextField
						id={NAME_FIELD}
						className="flex-1 min-w-0"
						label={t("agents:coding.name")}
						error={missing === "name" ? t("agents:page.nameRequired") : undefined}
						required
						value={name}
						onInput={(next) => {
							setName(next);
							setMissing(null);
						}}
						placeholder={t("agents:page.presetNamePlaceholder")}
					/>
				</div>
				<TextField
					label={t("agents:page.theme")}
					value={theme}
					onInput={setTheme}
					placeholder={t("agents:page.presetThemePlaceholder")}
				/>
				<TextField
					label={t("agents:page.whenToDelegate")}
					value={description}
					onInput={setDescription}
					placeholder={t("agents:page.whenToDelegatePlaceholder")}
				/>
				<TextField
					label={t("agents:page.modelOverride")}
					value={model}
					onInput={(next) => {
						setModel(next);
						setAccount(keepAccount(model, next, account));
					}}
					placeholder={t("agents:page.modelOverridePlaceholder")}
				/>
				<AccountSelect
					id="presetAccount"
					label={t("agents:page.modelAccount")}
					model={model}
					value={account}
					onChange={setAccount}
					valueKind="slug"
				/>
				<AgentCompactionFields value={compaction} onChange={setCompaction} />
				<TextAreaField
					label={t("agents:page.systemPrompt")}
					value={systemPrompt}
					onInput={setSystemPrompt}
					placeholder={t("agents:page.systemPromptPlaceholder")}
					rows={5}
					mono
				/>
				<TextField
					label={t("agents:page.toolsAllowed")}
					hint={t("agents:page.allowHint")}
					value={toolsAllow}
					onInput={setToolsAllow}
					placeholder="Read, Glob, Grep, web_search"
				/>
				<TextField
					label={t("agents:page.toolsDenied")}
					hint={t("agents:page.denyHint")}
					value={toolsDeny}
					onInput={setToolsDeny}
					placeholder="exec, Write"
				/>
				<Checkbox
					label={t("agents:page.delegateOnly")}
					hint={t("agents:page.delegateOnlyHint")}
					checked={delegateOnly}
					onChange={setDelegateOnly}
				/>
				<Disclosure label={t("agents:page.advancedToml")}>
					<TextAreaField
						label={t("agents:page.advancedToml")}
						hideLabel
						error={tomlError}
						value={advancedToml}
						onInput={(next) => {
							setAdvancedDirty(true);
							setTomlError(null);
							setAdvancedToml(next);
						}}
						placeholder={PRESET_TOML_PLACEHOLDER}
						rows={8}
						mono
					/>
				</Disclosure>

				<Actions align="end">
					<FormMessage error={error} />
					<Button onClick={onCancel}>{t("common:actions.cancel")}</Button>
					<SaveButton
						type="submit"
						saving={saving}
						label={isEdit ? t("agents:page.saveSubAgent") : t("agents:page.createSubAgent")}
					/>
				</Actions>
			</form>
		</Page>
	);
}
