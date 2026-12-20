// ── SessionHeader Preact component ───────────────────────────
//
// The agent, the name and the "…" menu of the active session, and its node
// selector, in the toolbar of the chat page.

import type { VNode } from "preact";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import * as gon from "../gon";
import { agentDisplayName, parseAgentsListPayload, sendRpc } from "../helpers";
import { t, useTranslation } from "../i18n";
import { withReason } from "../refusal";
import { channelBindingLabel, clearActiveSession, fetchSessions, isChannelUnbindableSession } from "../sessions";
import { renameSession, setSessionAgent } from "../sessions/session-actions";
import { hasGeneratedKey, sessionDisplayName } from "../sessions/session-label";
import { saveSessionAsMarkdown } from "../sessions/session-markdown";
import { sessionMenu as buildSessionMenu } from "../sessions/session-menu";
import { sessionStore } from "../stores/session-store";
import { showToast } from "../ui";
import { type AgentOption, SessionAgent } from "./SessionAgent";
import { Combobox } from "./ui/Combobox";
import { classNames } from "./ui/class-names";
import type { ComboboxOption } from "./ui/combobox-options";
import { InlineEdit } from "./ui/InlineEdit";
import { MenuButton, type MenuItem, type MenuSpec } from "./ui/Menu";
import { isPhone } from "./ui/viewport";

// ── Types ────────────────────────────────────────────────────

interface NodeInfo {
	nodeId: string;
	displayName?: string;
	platform?: string;
	[key: string]: unknown;
}

/**
 * Draws into two regions of the toolbar from one instance: one set of RPCs and
 * subscriptions instead of one per region.
 */
export interface SessionHeaderProps {
	nameMount: HTMLElement | null;
	selectorsMount: HTMLElement | null;
	/** Where there is no room for the name of the agent. */
	agentIconOnly?: boolean;
	/** Where there is no room for the name of the node. */
	nodeIconOnly?: boolean;
	/** Items of the page, after those of the session in its menu. */
	extraMenuItems: () => MenuItem[];
}

// ── Helpers ──────────────────────────────────────────────────

function isSshTargetNode(node: NodeInfo | null): boolean {
	return node?.platform === "ssh" || String(node?.nodeId || "").startsWith("ssh:");
}

function nodeOptionLabel(node: NodeInfo | null): string {
	if (!node) return t("sessions:header.local");
	if (node.displayName) return node.displayName;
	if (isSshTargetNode(node)) {
		const target = String(node.nodeId || "").replace(/^ssh:/, "");
		return t("sessions:header.sshTarget", { target });
	}
	return node.nodeId;
}

// ── Component ────────────────────────────────────────────────

export function SessionHeader({
	nameMount,
	selectorsMount,
	agentIconOnly = false,
	nodeIconOnly,
	extraMenuItems,
}: SessionHeaderProps): VNode {
	const { t: sessionT } = useTranslation("sessions");
	const session = sessionStore.activeSession.value;
	// The fields of a session are not signals: this one says that they changed.
	void session?.dataVersion.value;
	const currentKey = sessionStore.activeSessionKey.value;
	const gonAgentsPayload = parseAgentsListPayload(gon.get("agents") as never);
	const initialAgentOptions: AgentOption[] = Array.isArray(gonAgentsPayload?.agents)
		? (gonAgentsPayload.agents as AgentOption[])
		: [];
	const initialDefaultAgentId = typeof gonAgentsPayload?.defaultId === "string" ? gonAgentsPayload.defaultId : "main";

	const [renamingKey, setRenamingKey] = useState<string | null>(null);
	const renaming = renamingKey === currentKey;
	const [clearing, setClearing] = useState(false);
	const [savingMarkdown, setSavingMarkdown] = useState(false);
	const [switchingAgent, setSwitchingAgent] = useState(false);
	const [agentOptions, setAgentOptions] = useState<AgentOption[]>(initialAgentOptions);
	const [defaultAgentId, setDefaultAgentId] = useState(initialDefaultAgentId);
	const [agentOptionsLoaded, setAgentOptionsLoaded] = useState(initialAgentOptions.length > 0);
	const [nodeOptions, setNodeOptions] = useState<NodeInfo[]>([]);
	const [switchingNode, setSwitchingNode] = useState(false);
	const title = useRef<HTMLDivElement>(null);

	// Until the list has come, a generated key tells nothing about the session.
	const named = !!session || !hasGeneratedKey(currentKey);
	const fullName = named ? sessionDisplayName(session ?? { key: currentKey }) : t("common:status.loading");

	const isMain = currentKey === "main";
	const isCron = currentKey.startsWith("cron:");
	const canRename = !(isMain || isCron);
	const canUnbindChannel = !!session && isChannelUnbindableSession(session.toMeta());
	const boundChannelLabel = session ? channelBindingLabel(session.toMeta()) : "";
	const currentAgentId = session?.agent_id || defaultAgentId || "main";
	const currentNodeId = session?.node_id || "";

	useEffect(() => {
		let cancelled = false;
		sendRpc("agents.list", {}).then((res) => {
			if (cancelled) return;
			if (!res?.ok) {
				setAgentOptionsLoaded(true);
				return;
			}
			const parsed = parseAgentsListPayload(res.payload as never);
			setDefaultAgentId(parsed.defaultId);
			setAgentOptions(parsed.agents as AgentOption[]);
			// The sidebar and the tab title read agent names from the gon data.
			gon.set("agents", parsed.agents);
			setAgentOptionsLoaded(true);
		});
		return () => {
			cancelled = true;
		};
	}, [currentKey]);

	// Fetch connected nodes and subscribe to presence updates.
	useEffect(() => {
		let cancelled = false;
		const fetchNodes = (): void => {
			sendRpc<NodeInfo[]>("node.list", {}).then((res) => {
				if (cancelled || !res?.ok) return;
				setNodeOptions(Array.isArray(res.payload) ? res.payload : []);
			});
		};
		fetchNodes();
		const unsub = onEvent("presence", () => {
			if (!cancelled) fetchNodes();
		});
		return () => {
			cancelled = true;
			unsub();
		};
	}, [currentKey]);

	/** A refused name stays in the field, to be tried again. */
	const commitRename = async (name: string): Promise<void> => {
		if (await renameSession(currentKey, name)) setRenamingKey((key) => (key === currentKey ? null : key));
	};

	const [generatingTitle, setGeneratingTitle] = useState(false);
	const onGenerateTitle = useCallback(() => {
		setGeneratingTitle(true);
		sendRpc<{ label?: string }>("sessions.generate_title", { key: currentKey })
			.then((res) => {
				if (!res?.ok) {
					showToast(withReason(sessionT("header.generateTitleFailed"), res?.error), "error");
					return;
				}
				fetchSessions();
			})
			.finally(() => setGeneratingTitle(false));
	}, [currentKey]);

	const onClear = useCallback(async () => {
		if (clearing) return;
		const count = sessionStore.getByKey(currentKey)?.messageCount || 0;
		if (count > 0) {
			const yes = await confirmAction({
				title: sessionT("header.clearConfirm", { name: fullName }),
				text: sessionT("header.deletedMessages", { count }),
				confirmLabel: sessionT("header.clearTooltip"),
				tone: "danger",
			});
			if (!yes) return;
		}
		setClearing(true);
		await clearActiveSession().finally(() => setClearing(false));
	}, [clearing, currentKey, fullName]);

	const onSaveMarkdown = useCallback(() => {
		if (savingMarkdown) return;
		setSavingMarkdown(true);
		saveSessionAsMarkdown(currentKey, fullName)
			.then(() => showToast(sessionT("header.markdownSaved"), "success"))
			.catch((error: unknown) => showToast(withReason(sessionT("header.markdownSaveFailed"), error), "error"))
			.finally(() => setSavingMarkdown(false));
	}, [currentKey, fullName, savingMarkdown]);

	// A session attached to a chat runs every turn as an untrusted public turn:
	// no tools, no memory, no project context, because the chat's history holds
	// other people's messages. Releasing it is the only way back, so the control
	// says what it restores rather than just "Unbind".
	//
	// No confirmation: this is reversible with `/attach` from the chat, and the
	// shared confirm dialog labels its action button "Delete", which reads far
	// more destructive than what happens.
	const [unbinding, setUnbinding] = useState(false);
	const onUnbindChannel = useCallback(() => {
		if (!(session && canUnbindChannel)) return;
		setUnbinding(true);
		sendRpc("sessions.patch", { key: currentKey, channelBinding: null })
			.then((res) => {
				if (!res?.ok) {
					showToast(withReason(sessionT("header.releaseFailed"), res?.error), "error");
					return;
				}
				showToast(
					boundChannelLabel
						? sessionT("header.releasedFromNamedChannel", { channel: boundChannelLabel })
						: sessionT("header.releasedFromChannel"),
					"success",
				);
				fetchSessions();
			})
			.finally(() => setUnbinding(false));
	}, [boundChannelLabel, canUnbindChannel, currentKey, session]);

	const onAgentChange = useCallback(
		(nextAgentId: string) => {
			if (!nextAgentId || nextAgentId === currentAgentId || switchingAgent) {
				return;
			}
			setSwitchingAgent(true);
			void setSessionAgent(currentKey, nextAgentId).finally(() => setSwitchingAgent(false));
		},
		[currentAgentId, currentKey, switchingAgent],
	);

	const onNodeChange = useCallback(
		(nextNodeId: string) => {
			if (switchingNode) return;
			setSwitchingNode(true);
			sendRpc("nodes.set_session", {
				session_key: currentKey,
				node_id: nextNodeId || null,
			})
				.then((res) => {
					if (!res?.ok) {
						showToast(withReason(sessionT("header.nodeSwitchFailed"), res?.error), "error");
						return;
					}
					if (session) {
						session.node_id = nextNodeId || null;
						session.dataVersion.value++;
					}
					fetchSessions();
				})
				.finally(() => {
					setSwitchingNode(false);
				});
		},
		[currentKey, session, switchingNode],
	);

	const hasCurrentAgentOption = agentOptions.some((agent) => agent.id === currentAgentId);
	const canSwitchAgent =
		!isCron && agentOptionsLoaded && (agentOptions.length > 1 || (agentOptions.length > 0 && !hasCurrentAgentOption));

	const shouldShowNodePicker = !isCron && (nodeOptions.length > 0 || Boolean(currentNodeId));
	const hasCurrentNodeOption = currentNodeId === "" || nodeOptions.some((node) => node.nodeId === currentNodeId);
	let nodeSelectOptions: ComboboxOption[] = [
		{ value: "", label: sessionT("header.local") },
		...nodeOptions.map((node) => ({
			value: node.nodeId,
			label: nodeOptionLabel(node),
			meta: isSshTargetNode(node) ? "OpenSSH" : node.platform,
		})),
	];
	if (!hasCurrentNodeOption && currentNodeId) {
		const fallbackLabel = nodeOptionLabel({ nodeId: currentNodeId });
		nodeSelectOptions = [
			{
				value: currentNodeId,
				label: switchingNode ? sessionT("header.switching") : fallbackLabel,
			},
			...nodeSelectOptions,
		];
	}

	const node = currentNodeId ? nodeOptions.find((option) => option.nodeId === currentNodeId) : undefined;
	const agentName = agentDisplayName(currentAgentId);
	const where = currentNodeId
		? sessionT("header.agentOnNode", {
				agent: agentName,
				node: nodeOptionLabel(node ?? { nodeId: currentNodeId }),
			})
		: agentName;

	const menu = (): MenuSpec => {
		const items: MenuItem[] = [];
		if (canRename) {
			items.push({
				id: "auto-title",
				label: sessionT("header.autoTitle"),
				icon: "spark",
				disabled: generatingTitle,
				title: sessionT("header.generateTitleTooltip"),
				onSelect: onGenerateTitle,
			});
		}
		items.push({
			id: "markdown",
			label: sessionT("header.saveMarkdownTooltip"),
			icon: "file",
			disabled: savingMarkdown,
			onSelect: onSaveMarkdown,
		});
		if (canUnbindChannel) {
			items.push({
				id: "unbind",
				label: sessionT("header.releaseChannel"),
				icon: "link",
				disabled: unbinding,
				title: boundChannelLabel
					? sessionT("header.attachedToNamedChannel", { channel: boundChannelLabel })
					: sessionT("header.attachedToChannel"),
				onSelect: onUnbindChannel,
			});
		}
		const extra = extraMenuItems();
		if (extra.length) items.push({ ...extra[0], separatorBefore: true }, ...extra.slice(1));
		// A phone shows the agent under the name of the session.
		if (canSwitchAgent && isPhone()) {
			for (const agent of agentOptions) {
				items.push({
					id: `agent:${agent.id}`,
					label: `${agent.emoji ? `${agent.emoji} ` : ""}${agent.name}`,
					checked: agent.id === currentAgentId,
					disabled: switchingAgent,
					heading: agent === agentOptions[0] ? sessionT("header.sessionAgent") : undefined,
					onSelect: () => onAgentChange(agent.id),
				});
			}
		}
		// A narrow toolbar has no room for the picker.
		if (shouldShowNodePicker && !selectorsMount?.offsetWidth) {
			for (const option of nodeSelectOptions) {
				items.push({
					id: `node:${option.value}`,
					label: option.label,
					description: option.meta,
					checked: option.value === currentNodeId,
					disabled: switchingNode,
					heading: option === nodeSelectOptions[0] ? sessionT("header.sessionNode") : undefined,
					onSelect: () => onNodeChange(option.value),
				});
			}
		}
		if (isMain) {
			items.push({
				id: "clear",
				label: sessionT("header.clearTooltip"),
				icon: "eraser",
				danger: true,
				disabled: clearing,
				separatorBefore: true,
				onSelect: () => void onClear(),
			});
		}
		if (!session) return { label: fullName || t("chat:ctx.sec.session"), items };
		return buildSessionMenu(session, {
			anchor: () => {
				const box = title.current?.getBoundingClientRect();
				return { x: box?.left ?? 0, y: box?.bottom ?? 0 };
			},
			onRename: () => setRenamingKey(currentKey),
			extras: items,
		});
	};

	return (
		<>
			{nameMount
				? createPortal(
						<>
							{renaming && agentIconOnly ? null : (
								<>
									<div className="chat-toolbar__agent">
										<SessionAgent
											agentId={currentAgentId}
											name={agentDisplayName(currentAgentId)}
											agents={agentOptions}
											defaultAgentId={defaultAgentId}
											canSwitch={canSwitchAgent}
											switching={switchingAgent}
											iconOnly={agentIconOnly}
											onSelect={onAgentChange}
										/>
									</div>
									<span className="chat-toolbar__slash" aria-hidden="true">
										/
									</span>
								</>
							)}
							<div className={classNames("chat-toolbar__title", renaming && "is-renaming")} ref={title}>
								{renaming ? (
									<InlineEdit
										value={fullName}
										label={sessionT("list.sessionName")}
										returnFocus={title}
										onCommit={(name) => void commitRename(name)}
										onCancel={() => setRenamingKey(null)}
									/>
								) : (
									<MenuButton
										variant="ghost"
										className="min-w-0"
										// Two lines on a phone.
										data-any-height
										label={t("chat:a11y.sessionActions", { name: fullName })}
										getMenu={menu}
									>
										<span className="chat-toolbar__names">
											<span>{fullName}</span>
											<span className="chat-toolbar__where">{where}</span>
										</span>
									</MenuButton>
								)}
							</div>
						</>,
						nameMount,
					)
				: null}
			{selectorsMount && shouldShowNodePicker
				? createPortal(
						<Combobox
							chip="default"
							icon="server"
							iconOnly={nodeIconOnly}
							aria-label={sessionT("header.sessionNode")}
							options={nodeSelectOptions}
							value={currentNodeId}
							onChange={onNodeChange}
							disabled={switchingNode}
						/>,
						selectorsMount,
					)
				: null}
		</>
	);
}
