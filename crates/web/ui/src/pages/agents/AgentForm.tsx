// Creates or edits an agent one chats with: who it is, its model, what it may use.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { Actions, PageHeader } from "../../components/ui/Card";
import { Checkbox, RadioGroup } from "../../components/ui/Checkbox";
import { Disclosure } from "../../components/ui/Disclosure";
import { EmojiField } from "../../components/ui/EmojiField";
import { Fieldset } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { SaveButton } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { refresh as refreshGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { refusalReason } from "../../rpc-error";
import type { RpcError, RpcResponse } from "../../types";
import { type AgentCompaction, AgentCompactionFields } from "./AgentCompactionFields";
import { askAgain } from "./agent-rpc";
import type { AgentPersona, PresetFields } from "./agent-types";
import {
	buildCapabilitiesToml,
	PRESET_TOML_PLACEHOLDER,
	parseCsvList,
	stripTomlSections,
	toAgentId,
	tomlModel,
} from "./preset-toml";

interface AgentFormProps {
	/** Null for a new one. */
	agent: AgentPersona | null;
	onSave: () => void;
	onCancel: () => void;
}

interface AgentParams {
	name: string;
	emoji: string | null;
	theme: string | null;
	id: string;
}

interface McpServer {
	name: string;
	enabled?: boolean;
	display_name?: string;
}

type McpMode = "all" | "allow" | "deny";

const ID_FIELD = "agentId";
const NAME_FIELD = "agentName";

export function AgentForm({ agent, onSave, onCancel }: AgentFormProps): VNode {
	const isEdit = !!agent;
	const [id, setId] = useState(agent?.id || "");
	const [name, setName] = useState(agent?.name || "");
	const [emoji, setEmoji] = useState(agent?.emoji || "");
	const [theme, setTheme] = useState(agent?.theme || "");
	const [soul, setSoul] = useState("");
	// What is typed before the saved text is here would replace it.
	const [soulLoaded, setSoulLoaded] = useState(!isEdit);
	const [presetToml, setPresetToml] = useState("");
	const [compaction, setCompaction] = useState<AgentCompaction>({ model: "", account: "", instructions: "" });
	const [compactionDirty, setCompactionDirty] = useState(false);
	const [account, setAccount] = useState("");
	const [accountDirty, setAccountDirty] = useState(false);
	// Saving rewrites the whole preset, so nothing may change before it is here.
	const [presetLoaded, setPresetLoaded] = useState(!isEdit);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loads, setLoads] = useState(0);
	// Once the agent is there, sending the form again changes it: a second creation would be refused.
	const [created, setCreated] = useState(isEdit);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [missing, setMissing] = useState<"id" | "name" | null>(null);

	const [mcpMode, setMcpMode] = useState<McpMode>("all");
	const [mcpServers, setMcpServers] = useState<string[]>([]);
	const [availableMcpServers, setAvailableMcpServers] = useState<McpServer[]>([]);
	const [sandboxMode, setSandboxMode] = useState("");
	const [skillsAllow, setSkillsAllow] = useState("");
	const [skillsAllowSet, setSkillsAllowSet] = useState(false);
	const [skillsDeny, setSkillsDeny] = useState("");
	const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);

	function loadFailed(refusal: RpcError | undefined): void {
		setLoadError(t("agents:page.settingsFailed", { error: refusalReason(refusal) }));
	}

	useEffect(() => {
		if (isEdit && soulLoaded) return;
		// A new agent starts with the soul of the main one, unless its own is already being written.
		askAgain<{ soul?: string | null }>("agents.identity.get", { agent_id: agent?.id ?? "main" }).then((res) => {
			if (isEdit && !res?.ok) {
				loadFailed(res?.error);
				return;
			}
			setSoul((typed) => typed || res?.payload?.soul || "");
			setSoulLoaded(true);
		});
	}, [loads]);

	useEffect(() => {
		sendRpc("mcp.list", {}).then((res) => {
			if (res?.ok && Array.isArray(res.payload)) {
				setAvailableMcpServers(
					(res.payload as McpServer[]).map((server) => ({
						name: typeof server.name === "string" ? server.name : "",
						enabled: server.enabled !== false,
						display_name: typeof server.display_name === "string" ? server.display_name : undefined,
					})),
				);
			}
		});
	}, []);

	useEffect(() => {
		if (presetLoaded) return;
		askAgain("agents.preset.get", { id: agent?.id }).then((res) => {
			if (!res?.ok) {
				loadFailed(res?.error);
				return;
			}
			const payload = res.payload as { toml?: string; fields?: PresetFields };
			if (payload?.toml?.trim()) {
				setPresetToml(payload.toml);
			}
			setPresetLoaded(true);
			const fields = payload?.fields;
			if (fields) {
				setAccount(fields.account || "");
				setCompaction({
					model: fields.compaction_model || "",
					account: fields.compaction_account || "",
					instructions: fields.compaction_instructions || "",
				});
				if (fields.mcp) {
					setMcpMode(fields.mcp.mode as McpMode);
					setMcpServers(fields.mcp.servers || []);
					if (fields.mcp.mode !== "all") setCapabilitiesOpen(true);
				}
				if (fields.sandbox) {
					setSandboxMode(fields.sandbox.mode || "");
					if (fields.sandbox.mode) setCapabilitiesOpen(true);
				}
				if (fields.skills) {
					if (Array.isArray(fields.skills.allow)) {
						setSkillsAllow(fields.skills.allow.join(", "));
						setSkillsAllowSet(true);
					}
					setSkillsDeny((fields.skills.deny || []).join(", "));
					if (Array.isArray(fields.skills.allow) || (fields.skills.deny && fields.skills.deny.length > 0)) {
						setCapabilitiesOpen(true);
					}
				}
			}
		});
	}, [loads]);

	function buildParams(): AgentParams {
		return {
			id: agent ? agent.id : id.trim(),
			name: name.trim(),
			emoji: emoji.trim() || null,
			theme: theme.trim() || null,
		};
	}

	/** The TOML to write, or null when the agent keeps the one it has, or none. */
	function tomlToSave(): string | null {
		// The capability fields write the [mcp], [sandbox] and [skills] sections, also when their panel
		// was folded again before saving. The rest of the TOML stays as it is.
		const capabilitiesConfigured =
			mcpMode !== "all" || mcpServers.length > 0 || sandboxMode !== "" || skillsAllowSet || skillsDeny.trim() !== "";
		const written = presetToml.trim();
		// Also when the TOML is empty: it clears the restrictions the user removed.
		if (!(capabilitiesOpen || capabilitiesConfigured)) {
			return compactionDirty || accountDirty || written ? written : null;
		}
		const generated = buildCapabilitiesToml({
			mcp: { mode: mcpMode, servers: mcpServers },
			sandbox: { mode: sandboxMode || null },
			skills: {
				allow: skillsAllowSet ? parseCsvList(skillsAllow) : null,
				deny: parseCsvList(skillsDeny),
			},
		});
		// Top-level keys go before the first section: after it, `model` would belong to that section.
		const rawWithoutStructured = stripTomlSections(written, ["mcp", "sandbox", "skills"]).trim();
		return rawWithoutStructured ? `${rawWithoutStructured}\n\n${generated}` : generated;
	}

	/** Saves what `agents.update` does not take. Gives back why it was refused, or null. */
	async function saveRest(agentId: string): Promise<string | null> {
		const written = soul.trim();
		const toml = tomlToSave();
		const done: Promise<RpcResponse> = Promise.resolve({ ok: true });
		const [soulRes, tomlRes] = await Promise.all([
			written ? sendRpc("agents.identity.update_soul", { agent_id: agentId, soul: written }) : done,
			toml === null
				? done
				: sendRpc("agents.preset.save", {
						id: agentId,
						toml,
						// Untouched fields stay as the TOML has them.
						...(accountDirty ? { account } : {}),
						...(compactionDirty
							? {
									compaction_model: compaction.model,
									compaction_account: compaction.account,
									compaction_instructions: compaction.instructions,
								}
							: {}),
					}),
		]);
		if (!tomlRes?.ok) return t("agents:page.saveSettingsFailed", { error: refusalReason(tomlRes?.error) });
		return soulRes?.ok ? null : t("agents:page.saveSoulFailed", { error: refusalReason(soulRes?.error) });
	}

	function ask(field: "id" | "name"): void {
		setMissing(field);
		document.getElementById(field === "id" ? ID_FIELD : NAME_FIELD)?.focus();
	}

	async function save(event: Event): Promise<void> {
		event.preventDefault();
		setError(null);
		if (!(isEdit || id.trim())) {
			ask("id");
			return;
		}
		if (!name.trim()) {
			ask("name");
			return;
		}
		setSaving(true);
		const params = buildParams();
		const res = await sendRpc(created ? "agents.update" : "agents.create", params);
		if (res?.ok) setCreated(true);
		const refused = res?.ok
			? await saveRest(params.id)
			: t("agents:page.saveFailed", { error: refusalReason(res?.error) });
		setSaving(false);
		if (refused) {
			setError(refused);
			return;
		}
		refreshGon();
		onSave();
	}

	function leave(): void {
		// Created, but not all of it: the list does not know the agent yet.
		if (created && !isEdit) {
			refreshGon();
			onSave();
		} else onCancel();
	}

	return (
		<Page scrolls width="narrow">
			<PageHeader
				title={isEdit ? t("agents:page.editTitle", { name: agent?.name }) : t("agents:page.newAgent")}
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
			<form noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
				{isEdit ? null : (
					<TextField
						id={ID_FIELD}
						label={t("agents:page.idLabel")}
						hint={t("agents:page.idHint")}
						error={missing === "id" ? t("agents:page.idRequired") : undefined}
						required
						value={id}
						disabled={created}
						onInput={(next) => {
							setId(toAgentId(next));
							setMissing(null);
						}}
						placeholder={t("agents:page.idPlaceholder")}
						maxLength={50}
					/>
				)}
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
						placeholder={t("agents:page.namePlaceholder")}
					/>
				</div>
				<TextField
					label={t("agents:page.theme")}
					value={theme}
					onInput={setTheme}
					placeholder={t("agents:page.themePlaceholder")}
				/>
				<TextAreaField
					label={t("agents:page.soul")}
					hint={t("agents:page.soulHint")}
					value={soul}
					onInput={setSoul}
					placeholder={soulLoaded ? t("agents:page.soulPlaceholder") : t("common:status.loading")}
					rows={4}
					mono
					disabled={!soulLoaded}
				/>

				<AccountSelect
					id="agentAccount"
					label={t("agents:page.modelAccount")}
					model={tomlModel(presetToml)}
					value={account}
					onChange={(next) => {
						setAccount(next);
						setAccountDirty(true);
					}}
					valueKind="slug"
					disabled={!presetLoaded}
				/>
				<AgentCompactionFields
					value={compaction}
					onChange={(value) => {
						setCompaction(value);
						setCompactionDirty(true);
					}}
					disabled={!presetLoaded}
				/>

				<Disclosure label={t("agents:page.capabilities")} defaultOpen={capabilitiesOpen} onToggle={setCapabilitiesOpen}>
					<p className="m-0 an-type-small text-ink-muted">{t("agents:page.capabilitiesHint")}</p>

					<Fieldset legend={t("agents:page.mcpServers")}>
						<RadioGroup
							label={t("agents:page.mcpServers")}
							hideLabel
							inline
							value={mcpMode}
							onChange={setMcpMode}
							disabled={!presetLoaded}
							options={[
								{ value: "all", label: t("agents:page.allServers") },
								{ value: "allow", label: t("agents:page.onlySelected") },
								{ value: "deny", label: t("agents:page.allExcept") },
							]}
						/>
						{mcpMode === "all" ? null : availableMcpServers.length > 0 ? (
							<div className="flex flex-col gap-2">
								{availableMcpServers.map((server) => (
									<Checkbox
										key={server.name}
										label={[server.display_name || server.name, server.enabled ? "" : t("agents:page.disabled")]
											.filter(Boolean)
											.join(" ")}
										checked={mcpServers.includes(server.name)}
										disabled={!presetLoaded}
										onChange={(checked) =>
											setMcpServers(
												checked ? [...mcpServers, server.name] : mcpServers.filter((other) => other !== server.name),
											)
										}
									/>
								))}
							</div>
						) : (
							<p className="m-0 an-type-small text-ink-muted">{t("agents:page.noMcp")}</p>
						)}
					</Fieldset>

					<SelectField
						label={t("agents:page.sandbox")}
						value={sandboxMode}
						onChange={setSandboxMode}
						disabled={!presetLoaded}
						options={[
							{ value: "", label: t("agents:page.inheritGlobal") },
							{ value: "all", label: t("agents:page.alwaysSandbox") },
							{ value: "off", label: t("agents:page.noSandbox") },
							{ value: "non-main", label: t("agents:page.nonMainOnly") },
						]}
					/>

					<TextField
						label={t("agents:page.skillsAllowed")}
						hint={t("agents:page.allowHint")}
						value={skillsAllow}
						onInput={(next) => {
							setSkillsAllow(next);
							setSkillsAllowSet(next.trim().length > 0);
						}}
						placeholder="web_search, research"
						disabled={!presetLoaded}
					/>
					<TextField
						label={t("agents:page.skillsDenied")}
						hint={t("agents:page.denyHint")}
						value={skillsDeny}
						onInput={setSkillsDeny}
						placeholder="gaming, social-media"
						disabled={!presetLoaded}
					/>

					<Disclosure label={t("agents:page.advancedToml")}>
						<TextAreaField
							label={t("agents:page.advancedToml")}
							hideLabel
							value={presetToml}
							onInput={setPresetToml}
							placeholder={presetLoaded ? PRESET_TOML_PLACEHOLDER : t("common:status.loading")}
							disabled={!presetLoaded}
							rows={6}
							wrap="off"
							mono
						/>
					</Disclosure>
				</Disclosure>

				<Actions align="end">
					<FormMessage error={error} />
					<Button onClick={leave}>{t("common:actions.cancel")}</Button>
					<SaveButton
						type="submit"
						saving={saving}
						label={isEdit ? t("agents:page.saveAgent") : t("agents:page.createAgent")}
						disabled={!presetLoaded}
					/>
				</Actions>
			</form>
		</Page>
	);
}
