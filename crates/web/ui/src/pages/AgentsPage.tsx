// The agents page (Settings › Agents).
//
// CRUD UI for agent personas. "main" agent is editable inline
// and cannot be deleted.

import { type ComponentChildren, render, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../components/RichText";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { RetryNotice } from "../components/ui/Failures";
import { focusNext } from "../components/ui/kept-focus";
import { List } from "../components/ui/List";
import { Page } from "../components/ui/Page";
import { EmptyState, Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { confirmAction } from "../confirm";
import { refresh as refreshGon } from "../gon";
import { parseAgentsListPayload, sendRpc } from "../helpers";
import { useTranslation } from "../i18n";
import { reasonOf } from "../refusal";
import { navigate } from "../router";
import { settingsPath } from "../routes";
import { fetchSessions } from "../sessions";
import type { RpcResponse } from "../types";
import { showToast } from "../ui";
import { AgentForm } from "./agents/AgentForm";
import { AgentRow, ModeRow, PresetRow } from "./agents/AgentRows";
import { askAgain, parseModesPayload } from "./agents/agent-rpc";
import type { AgentPersona, ConfigPreset, ModePreset } from "./agents/agent-types";
import { presetText } from "./agents/built-in-text";
import { CodingAgentsTab } from "./agents/CodingAgentsTab";
import { PresetForm } from "./agents/PresetForm";

type AgentsTab = "chat" | "subagents" | "modes" | "coding";

const TABS_ID = "agents";
const NEW_BUTTON = '[data-opens="new"]';

let containerRef: HTMLElement | null = null;

export function initAgents(container: HTMLElement, subPath?: string | null): void {
	containerRef = container;
	render(<AgentsPageComponent subPath={subPath || undefined} />, container);
}

export function teardownAgents(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}

/** A list of the server. */
interface Loaded<T> {
	/** Null while it is not known. */
	items: T[] | null;
	/** Why the last call failed: the items are then older. */
	error: string | null;
}

type Update<T> = (change: (list: Loaded<T>) => Loaded<T>) => void;

const NOT_LOADED = { items: null, error: null };

interface AgentListProps<T> extends Loaded<T> {
	/** What the things of this tab are. */
	intro: ComponentChildren;
	onRetry: () => void;
	children: (items: T[]) => VNode;
}

/** The inside of a tab; its name is on the tab, so there is no title here. */
function AgentList<T>({ intro, items, error, onRetry, children }: AgentListProps<T>): VNode {
	return (
		<div className="flex flex-col gap-4">
			<p className="m-0 an-type-small text-ink-muted">{intro}</p>
			{error ? <RetryNotice onRetry={onRetry}>{error}</RetryNotice> : null}
			{items ? children(items) : error ? null : <Loading />}
		</div>
	);
}

function AgentsPageComponent({ subPath }: { subPath?: string }): VNode {
	const [agents, setAgents] = useState<Loaded<AgentPersona>>(NOT_LOADED);
	const [presets, setPresets] = useState<Loaded<ConfigPreset>>(NOT_LOADED);
	const [modes, setModes] = useState<Loaded<ModePreset>>(NOT_LOADED);
	const [defaultId, setDefaultId] = useState("main");
	const [editing, setEditing] = useState<null | "new" | AgentPersona>(subPath === "new" ? "new" : null);
	const [editingPreset, setEditingPreset] = useState<null | "new" | ConfigPreset>(null);
	const [addingCoding, setAddingCoding] = useState(false);
	const [creatingPresetId, setCreatingPresetId] = useState<string | null>(null);
	const [activeTab, setActiveTab] = useState<AgentsTab>(subPath === "coding" ? "coding" : "chat");
	const { t } = useTranslation("agents");

	function failed<T>(update: Update<T>, sentence: string, res: RpcResponse): void {
		update(({ items }) => ({ items, error: t(sentence, { error: reasonOf(res?.error) }) }));
	}

	function fetchAgents(): void {
		askAgain("agents.list", {}).then((res) => {
			if (!res?.ok) {
				failed(setAgents, "agents:page.loadFailed", res);
				return;
			}
			const parsed = parseAgentsListPayload(res.payload as Parameters<typeof parseAgentsListPayload>[0]);
			setDefaultId(parsed.defaultId);
			setAgents({
				items: parsed.agents.map(
					(agent) => ({ ...agent, id: agent.id || "", name: agent.name || agent.id || "" }) as AgentPersona,
				),
				error: null,
			});
		});
	}

	function fetchConfigPresets(): void {
		askAgain<{ presets?: ConfigPreset[] }>("agents.presets_list", {}).then((res) => {
			if (res?.ok) setPresets({ items: res.payload?.presets ?? [], error: null });
			else failed(setPresets, "agents:page.loadSubAgentsFailed", res);
		});
	}

	function fetchModes(): void {
		askAgain("modes.list", {}).then((res) => {
			if (res?.ok) setModes({ items: parseModesPayload(res.payload), error: null });
			else failed(setModes, "agents:page.loadModesFailed", res);
		});
	}

	useEffect(() => {
		fetchAgents();
		fetchConfigPresets();
		fetchModes();
	}, []);

	function retry<T>(load: () => void, update: Update<T>): () => void {
		return () => {
			update(({ items }) => ({ items, error: null }));
			load();
		};
	}

	/** True when the server did it; else says why not. */
	function succeeded(res: RpcResponse, failure: string): boolean {
		if (!res?.ok) showToast(t(failure, { error: reasonOf(res?.error) }), "error");
		return !!res?.ok;
	}

	async function onDelete(agent: AgentPersona): Promise<void> {
		const yes = await confirmAction({
			title: t("agents:page.deleteConfirm", { name: agent.name }),
			text: t("agents:page.deleteConfirmText"),
			confirmLabel: t("agents:page.deleteAgent"),
			tone: "danger",
		});
		if (!yes) return;
		if (!succeeded(await sendRpc("agents.delete", { id: agent.id }), "agents:page.deleteFailed")) return;
		refreshGon();
		fetchSessions();
		fetchAgents();
		fetchConfigPresets();
	}

	async function onRevertPreset(preset: ConfigPreset): Promise<void> {
		const yes = await confirmAction({
			title: t("agents:page.revertConfirm", { name: presetText(preset).name }),
			text: t("agents:page.revertConfirmText"),
			confirmLabel: t("agents:page.revert"),
			tone: "danger",
		});
		if (!yes) return;
		// An empty TOML removes what the user wrote over the built-in one.
		const res = await sendRpc("agents.preset.save", { id: preset.id, toml: "" });
		if (succeeded(res, "agents:page.revertFailed")) fetchConfigPresets();
	}

	async function onDeletePreset(preset: ConfigPreset): Promise<void> {
		const yes = await confirmAction({
			title: t("agents:page.deletePresetConfirm", { name: presetText(preset).name }),
			text: t("agents:page.deletePresetConfirmText"),
			confirmLabel: t("agents:page.deleteSubAgent"),
			tone: "danger",
		});
		if (!yes) return;
		const res = await sendRpc("agents.preset.delete", { id: preset.id });
		if (succeeded(res, "agents:page.deletePresetFailed")) fetchConfigPresets();
	}

	async function onSetDefault(agent: AgentPersona): Promise<void> {
		const res = await sendRpc("agents.set_default", { id: agent.id });
		if (!succeeded(res, "agents:page.setDefaultFailed")) return;
		setDefaultId(agent.id);
		refreshGon();
		fetchAgents();
	}

	async function onCreateFromPreset(preset: ConfigPreset): Promise<void> {
		setCreatingPresetId(preset.id);
		// The agent is told its name and theme: they stay the words of the preset, not those of the page.
		const created = await sendRpc("agents.create", {
			id: preset.id,
			name: preset.name || preset.id,
			emoji: preset.emoji || null,
			theme: preset.theme || null,
		});
		if (succeeded(created, "agents:page.addToChatFailed")) {
			const soul = preset.system_prompt_suffix?.trim();
			if (soul) {
				const res = await sendRpc("agents.identity.update_soul", { agent_id: preset.id, soul });
				succeeded(res, "agents:page.presetSoulFailed");
			}
			refreshGon();
			fetchSessions();
			fetchAgents();
			fetchConfigPresets();
		}
		setCreatingPresetId(null);
	}

	function closeAgent(): void {
		focusNext(editing === "new" ? NEW_BUTTON : `[data-agent-id="${editing?.id}"] [data-opens="edit"]`);
		setEditing(null);
	}

	function closePreset(): void {
		focusNext(
			editingPreset === "new" ? NEW_BUTTON : `[data-preset-id="${editingPreset?.id}"] button[aria-haspopup="menu"]`,
		);
		setEditingPreset(null);
	}

	if (editing) {
		return (
			<AgentForm
				agent={editing === "new" ? null : editing}
				onSave={() => {
					closeAgent();
					fetchAgents();
					fetchConfigPresets();
				}}
				onCancel={closeAgent}
			/>
		);
	}

	if (editingPreset) {
		return (
			<PresetForm
				preset={editingPreset === "new" ? null : editingPreset}
				onSave={() => {
					closePreset();
					fetchConfigPresets();
				}}
				onCancel={closePreset}
			/>
		);
	}

	const panels: Record<AgentsTab, () => VNode> = {
		chat: () => (
			<AgentList {...agents} intro={t("agents:page.chatAgentsIntro")} onRetry={retry(fetchAgents, setAgents)}>
				{(items) => (
					<List label={t("agents:page.chatAgents")}>
						{items.map((agent) => (
							<AgentRow
								key={agent.id}
								agent={agent}
								isDefault={agent.id === defaultId}
								onEdit={setEditing}
								onDelete={(gone) => void onDelete(gone)}
								onSetDefault={(chosen) => void onSetDefault(chosen)}
							/>
						))}
					</List>
				)}
			</AgentList>
		),
		subagents: () => (
			<AgentList
				{...presets}
				intro={<RichText text={t("agents:page.presetsIntro")} />}
				onRetry={retry(fetchConfigPresets, setPresets)}
			>
				{(items) =>
					items.length > 0 ? (
						<List label={t("agents:page.subAgents")}>
							{items.map((preset) => (
								<PresetRow
									key={preset.id}
									preset={preset}
									creating={creatingPresetId === preset.id}
									onCreate={(added) => void onCreateFromPreset(added)}
									onEdit={setEditingPreset}
									onDelete={(gone) => void onDeletePreset(gone)}
									onRevert={(reverted) => void onRevertPreset(reverted)}
								/>
							))}
						</List>
					) : (
						<EmptyState icon="agent" title={t("agents:page.presetsAllUsed")} />
					)
				}
			</AgentList>
		),
		modes: () => (
			<AgentList
				{...modes}
				intro={<RichText text={t("agents:page.modesIntro")} />}
				onRetry={retry(fetchModes, setModes)}
			>
				{(items) =>
					items.length > 0 ? (
						<List label={t("agents:page.modes")}>
							{items.map((mode) => (
								<ModeRow key={mode.id} mode={mode} />
							))}
						</List>
					) : (
						<EmptyState icon="sliders" title={t("agents:page.noModes")} />
					)
				}
			</AgentList>
		),
		coding: () => <CodingAgentsTab adding={addingCoding} onAdded={() => setAddingCoding(false)} />,
	};

	const actions: Record<AgentsTab, VNode> = {
		chat: (
			<Button variant="primary" icon="plus" data-opens="new" onClick={() => setEditing("new")}>
				{t("agents:page.newAgent")}
			</Button>
		),
		subagents: (
			<Button variant="primary" icon="plus" data-opens="new" onClick={() => setEditingPreset("new")}>
				{t("agents:page.newSubAgent")}
			</Button>
		),
		modes: <Button onClick={() => navigate(settingsPath("config"))}>{t("agents:page.editModes")}</Button>,
		coding: (
			<Button variant="primary" icon="plus" onClick={() => setAddingCoding(true)}>
				{t("agents:coding.addTitle")}
			</Button>
		),
	};

	return (
		<Page scrolls>
			<PageHeader title={t("settings:nav.items.agents")} actions={actions[activeTab]} />
			<TabBar
				label={t("settings:nav.items.agents")}
				idBase={TABS_ID}
				tabs={[
					{ id: "chat", label: t("agents:page.chatAgents"), count: agents.items?.length || undefined },
					{ id: "subagents", label: t("agents:page.subAgents"), count: presets.items?.length || undefined },
					{ id: "modes", label: t("agents:page.modes"), count: modes.items?.length || undefined },
					{ id: "coding", label: t("agents:coding.tab") },
				]}
				active={activeTab}
				onChange={setActiveTab}
			/>
			<TabPanel key={activeTab} idBase={TABS_ID} tab={activeTab}>
				{panels[activeTab]()}
			</TabPanel>
		</Page>
	);
}
