// Creates or edits a sub-agent: the role an agent gives to the work it delegates.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { Actions, PageHeader } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { Disclosure } from "../../components/ui/Disclosure";
import { EmojiField } from "../../components/ui/EmojiField";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { SaveButton } from "../../components/ui/SaveButton";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import { keepAccount } from "../../stores/account-store";
import type { RpcResponse } from "../../types";
import { type AgentCompaction, AgentCompactionFields } from "./AgentCompactionFields";
import { askAgain } from "./agent-rpc";
import type { ConfigPreset } from "./agent-types";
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
	// What is typed before the saved TOML is here would replace it.
	const [tomlLoaded, setTomlLoaded] = useState(!isEdit);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loads, setLoads] = useState(0);
	// Once the sub-agent is there, sending the form again changes it: a second creation would be refused.
	const [created, setCreated] = useState(isEdit);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [missing, setMissing] = useState<"id" | "name" | null>(null);

	const fields = {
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
	const initialFields = useRef(fields);

	useEffect(() => {
		if (tomlLoaded) return;
		askAgain<{ toml?: string }>("agents.preset.get", { id: preset?.id }).then((res) => {
			if (!res?.ok) {
				setLoadError(t("agents:page.tomlFailed", { error: refusalReason(res?.error) }));
				return;
			}
			setAdvancedToml(res.payload?.toml ?? "");
			setTomlLoaded(true);
		});
	}, [loads]);

	/** The server takes a TOML or fields, never both: the TOML goes first, then the fields changed here. */
	async function send(presetId: string): Promise<RpcResponse> {
		const method = created ? "agents.preset.update" : "agents.preset.create";
		if (!(advancedDirty && advancedToml.trim())) return sendRpc(method, { id: presetId, ...fields });
		const res = await sendRpc(method, { id: presetId, toml: advancedToml });
		if (!res?.ok) return res;
		setCreated(true);
		const saved: Record<string, unknown> = initialFields.current;
		const changed = Object.entries(fields).filter(([key, value]) => String(value) !== String(saved[key]));
		if (changed.length === 0) return res;
		return sendRpc("agents.preset.update", { id: presetId, ...Object.fromEntries(changed) });
	}

	function ask(field: "id" | "name"): void {
		setMissing(field);
		document.getElementById(field === "id" ? ID_FIELD : NAME_FIELD)?.focus();
	}

	async function onSubmit(event: Event): Promise<void> {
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
		const res = await send(trimmedId);
		setSaving(false);
		if (!res?.ok) {
			setError(t("agents:page.saveSubAgentFailed", { error: refusalReason(res?.error) }));
			return;
		}
		onSave();
	}

	function leave(): void {
		// Created, but not all of it: the list does not know the sub-agent yet.
		if (created && !isEdit) onSave();
		else onCancel();
	}

	return (
		<Page scrolls width="narrow">
			<PageHeader
				title={
					preset
						? t("agents:page.editTitle", { name: presetText(preset).name || preset.id })
						: t("agents:page.newSubAgent")
				}
				onBack={leave}
			/>
			{loadError ? (
				<Notice
					tone="error"
					actions={
						<Button
							size="sm"
							onClick={() => {
								setLoadError(null);
								setLoads(loads + 1);
							}}
						>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{loadError}
				</Notice>
			) : null}
			<form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
				<TextField
					id={ID_FIELD}
					label={t("agents:page.idLabel")}
					hint={isEdit ? undefined : t("agents:page.idHint")}
					error={missing === "id" ? t("agents:page.idRequired") : undefined}
					required
					value={id}
					disabled={created}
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
						value={advancedToml}
						onInput={(next) => {
							setAdvancedDirty(true);
							setAdvancedToml(next);
						}}
						placeholder={tomlLoaded ? PRESET_TOML_PLACEHOLDER : t("common:status.loading")}
						rows={8}
						mono
						disabled={!tomlLoaded}
					/>
				</Disclosure>

				<Actions align="end">
					<FormMessage error={error} />
					<Button onClick={leave}>{t("common:actions.cancel")}</Button>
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
