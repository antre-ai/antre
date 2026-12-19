// ── Settings > Agents page (Preact + JSX) ───────────────────
//
// CRUD UI for agent personas. "main" agent is editable inline
// and cannot be deleted.

import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { List } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page, Section } from "../components/ui/Page";
import { EmptyState, Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { confirmAction } from "../confirm";
import { refresh as refreshGon } from "../gon";
import { parseAgentsListPayload, sendRpc } from "../helpers";
import { useTranslation } from "../i18n";
import { useRowFocus } from "../row-focus";
import { fetchSessions } from "../sessions";
import type { RpcResponse } from "../types";
import { AgentForm } from "./agents/AgentForm";
import { AgentRow, ModeRow, PresetRow } from "./agents/AgentRows";
import { askAgain, parseModesPayload } from "./agents/agent-rpc";
import type { AgentPersona, ConfigPreset, ModePreset } from "./agents/agent-types";
import { CodingAgentsTab } from "./agents/CodingAgentsTab";
import { PresetForm } from "./agents/PresetForm";

type AgentsTab = "chat" | "subagents" | "modes" | "coding";

const TABS_ID = "agents";

let containerRef: HTMLElement | null = null;

export function initAgents(container: HTMLElement, subPath?: string | null): void {
	containerRef = container;
	render(
		<div className="flex-1 min-h-0 overflow-y-auto">
			<AgentsPageComponent subPath={subPath || undefined} />
		</div>,
		container,
	);
}

export function teardownAgents(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}

function AgentsPageComponent({ subPath }: { subPath?: string }): VNode {
	const [agents, setAgents] = useState<AgentPersona[]>([]);
	const [configPresets, setConfigPresets] = useState<ConfigPreset[]>([]);
	const [modes, setModes] = useState<ModePreset[]>([]);
	const [defaultId, setDefaultId] = useState("main");
	const [isLoading, setIsLoading] = useState(true);
	const [editing, setEditing] = useState<null | "new" | AgentPersona>(null);
	const [editingPreset, setEditingPreset] = useState<null | "new" | ConfigPreset>(null);
	const [creatingPresetId, setCreatingPresetId] = useState<string | null>(null);
	const [activeTab, setActiveTab] = useState<AgentsTab>(subPath === "coding" ? "coding" : "chat");
	const { t } = useTranslation("agents");
	const agentFocus = useRowFocus(agents.map((agent) => agent.id));
	const presetFocus = useRowFocus(configPresets.map((preset) => preset.id));
	const [error, setError] = useState<string | null>(null);

	function fetchAgents(): void {
		askAgain("agents.list", {}).then((res) => {
			setIsLoading(false);
			if (res?.ok) {
				const parsed = parseAgentsListPayload(res.payload as Parameters<typeof parseAgentsListPayload>[0]);
				setDefaultId(parsed.defaultId);
				setAgents(
					parsed.agents.map(
						(agent) => ({ ...agent, id: agent.id || "", name: agent.name || agent.id || "" }) as AgentPersona,
					),
				);
			} else {
				setError(res?.error?.message || t("common:errors.agentsLoadFailed"));
			}
		});
	}

	function fetchConfigPresets(): void {
		askAgain<{ presets?: ConfigPreset[] }>("agents.presets_list", {}).then((res) => {
			if (res.payload?.presets) setConfigPresets(res.payload.presets);
		});
	}

	function fetchModes(): void {
		askAgain("modes.list", {}).then((res) => {
			if (res.ok) setModes(parseModesPayload(res.payload));
		});
	}

	useEffect(() => {
		fetchAgents();
		fetchConfigPresets();
		fetchModes();
		if (subPath === "new") {
			setEditing("new");
		}
	}, []);

	function onDelete(agent: AgentPersona): void {
		confirmAction({
			title: t("agents:page.deleteConfirm", { name: agent.name }),
			text: t("agents:page.deleteConfirmText"),
			confirmLabel: t("common:actions.delete"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			agentFocus.leaving(agent.id);
			sendRpc("agents.delete", { id: agent.id }).then((res) => {
				if (res?.ok) {
					refreshGon();
					fetchSessions();
					fetchAgents();
					fetchConfigPresets();
				} else {
					setError(res?.error?.message || t("agents:page.deleteFailed"));
				}
			});
		});
	}

	function onRevertPreset(id: string): void {
		confirmAction({
			title: t("agents:page.revertConfirm", { id }),
			text: t("agents:page.revertConfirmText"),
			confirmLabel: t("agents:page.revert"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			// Remove the user override by saving an empty TOML (removes from antre.toml)
			sendRpc("agents.preset.save", { id, toml: "" }).then((res) => {
				if (res?.ok) {
					fetchConfigPresets();
				} else {
					setError(res?.error?.message || t("agents:page.revertFailed"));
				}
			});
		});
	}

	function onDeletePreset(preset: ConfigPreset): void {
		confirmAction({
			title: t("agents:page.deletePresetConfirm", { name: preset.name || preset.id }),
			confirmLabel: t("common:actions.delete"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			presetFocus.leaving(preset.id);
			sendRpc("agents.preset.delete", { id: preset.id }).then((res) => {
				if (res?.ok) {
					fetchConfigPresets();
				} else {
					setError(res?.error?.message || t("agents:page.deletePresetFailed"));
				}
			});
		});
	}

	function onSetDefault(agent: AgentPersona): void {
		sendRpc("agents.set_default", { id: agent.id }).then((res) => {
			if (res?.ok) {
				refreshGon();
				fetchAgents();
			} else {
				setError(res?.error?.message || t("common:errors.setDefaultFailed"));
			}
		});
	}

	function onCreateFromPreset(preset: ConfigPreset): void {
		setError(null);
		setCreatingPresetId(preset.id);
		presetFocus.leaving(preset.id);
		// The agent is told its name and theme: they stay the words of the preset, not those of the page.
		sendRpc("agents.create", {
			id: preset.id,
			name: preset.name || preset.id,
			emoji: preset.emoji || null,
			theme: preset.theme || null,
		}).then((createRes) => {
			if (!createRes?.ok) {
				setCreatingPresetId(null);
				setError(createRes?.error?.message || t("common:errors.agentFromPresetFailed"));
				return;
			}
			const promptSuffix = preset.system_prompt_suffix?.trim();
			const afterSoul: Promise<RpcResponse> = promptSuffix
				? sendRpc("agents.identity.update_soul", { agent_id: preset.id, soul: promptSuffix })
				: Promise.resolve({ ok: true, payload: undefined, error: undefined });
			afterSoul.then((soulRes) => {
				setCreatingPresetId(null);
				if (!soulRes?.ok) {
					setError(soulRes?.error?.message || t("common:errors.presetPromptCopyFailed"));
					return;
				}
				refreshGon();
				fetchSessions();
				fetchAgents();
				fetchConfigPresets();
			});
		});
	}

	if (isLoading) {
		return (
			<Page>
				<Loading />
			</Page>
		);
	}

	if (editing) {
		return (
			<AgentForm
				agent={editing === "new" ? null : editing}
				onSave={() => {
					setEditing(null);
					fetchAgents();
					fetchConfigPresets();
				}}
				onCancel={() => setEditing(null)}
			/>
		);
	}

	if (editingPreset) {
		return (
			<PresetForm
				preset={editingPreset === "new" ? null : editingPreset}
				onSave={() => {
					setEditingPreset(null);
					fetchConfigPresets();
				}}
				onCancel={() => setEditingPreset(null)}
			/>
		);
	}

	const panels: Record<AgentsTab, () => VNode> = {
		chat: () => (
			<Section title={t("agents:page.chatAgents")} hint={t("agents:page.chatAgentsIntro")}>
				<div ref={agentFocus.listRef}>
					<List label={t("agents:page.chatAgents")}>
						{agents.map((agent) => (
							<AgentRow
								key={agent.id}
								agent={agent}
								isDefault={!!agent.is_default || agent.id === defaultId}
								onEdit={setEditing}
								onDelete={onDelete}
								onSetDefault={onSetDefault}
							/>
						))}
					</List>
				</div>
			</Section>
		),
		subagents: () => (
			<Section title={t("agents:page.presetsTitle")} hint={<RichText text={t("agents:page.presetsIntro")} />}>
				{configPresets.length > 0 ? (
					<div ref={presetFocus.listRef}>
						<List label={t("agents:page.presetsTitle")}>
							{configPresets.map((preset) => (
								<PresetRow
									key={preset.id}
									preset={preset}
									creating={creatingPresetId === preset.id}
									onCreate={onCreateFromPreset}
									onEdit={setEditingPreset}
									onDelete={onDeletePreset}
									onRevert={onRevertPreset}
								/>
							))}
						</List>
					</div>
				) : (
					<EmptyState icon="agent" title={t("agents:page.presetsAllUsed")} />
				)}
			</Section>
		),
		modes: () => (
			<Section title={t("agents:page.modes")} hint={<RichText text={t("agents:page.modesIntro")} />}>
				{modes.length > 0 ? (
					<List label={t("agents:page.modes")}>
						{modes.map((mode) => (
							<ModeRow key={mode.id} mode={mode} />
						))}
					</List>
				) : (
					<EmptyState icon="sliders" title={t("agents:page.noModes")} />
				)}
			</Section>
		),
		coding: () => <CodingAgentsTab />,
	};

	return (
		<Page>
			<PageHeader
				title={t("settings:nav.items.agents")}
				actions={
					activeTab === "chat" ? (
						<Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
							{t("agents:page.newAgent")}
						</Button>
					) : activeTab === "subagents" ? (
						<Button variant="primary" icon="plus" onClick={() => setEditingPreset("new")}>
							{t("agents:page.newSubAgent")}
						</Button>
					) : null
				}
			/>
			<TabBar
				label={t("settings:nav.items.agents")}
				idBase={TABS_ID}
				tabs={[
					{ id: "chat", label: t("agents:page.chatAgents"), count: agents.length || undefined },
					{ id: "subagents", label: t("agents:page.subAgents"), count: configPresets.length || undefined },
					{ id: "modes", label: t("agents:page.modes"), count: modes.length || undefined },
					{ id: "coding", label: t("agents:coding.tab") },
				]}
				active={activeTab}
				onChange={setActiveTab}
			/>
			{error ? <Notice tone="error">{error}</Notice> : null}
			<TabPanel key={activeTab} idBase={TABS_ID} tab={activeTab}>
				{panels[activeTab]()}
			</TabPanel>
		</Page>
	);
}
