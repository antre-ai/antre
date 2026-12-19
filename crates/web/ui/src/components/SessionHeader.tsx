// ── SessionHeader Preact component ───────────────────────────
//
// The agent, the name and the "…" menu of the active session, and its node
// selector, in the toolbar of the chat page.

import type { VNode } from "preact";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import * as gon from "../gon";
import { agentDisplayName, parseAgentsListPayload, sendRpc } from "../helpers";
import { t, useTranslation } from "../i18n";
import {
	channelBindingLabel,
	clearActiveSession,
	clearSessionHistoryCache,
	fetchSessions,
	isArchivableSession,
	isChannelUnbindableSession,
	removeSessionFromClientState,
	switchSession,
} from "../sessions";
import { sessionDisplayName } from "../sessions/session-label";
import { saveSessionAsMarkdown } from "../sessions/session-markdown";
import { shareLinkDialog, shareVisibilityDialog } from "../share-dialogs";
import { sessionStore } from "../stores/session-store";
import { showToast } from "../ui";
import { type AgentOption, SessionAgent } from "./SessionAgent";
import { Combobox } from "./ui/Combobox";
import type { ComboboxOption } from "./ui/combobox-options";
import { MenuButton, type MenuItem, type MenuSpec } from "./ui/Menu";
import { isPhone } from "./ui/viewport";

// ── Types ────────────────────────────────────────────────────

interface NodeInfo {
	nodeId: string;
	displayName?: string;
	platform?: string;
	[key: string]: unknown;
}

interface SharePayload {
	path?: string;
	accessKey?: string;
}

/**
 * Draws into two regions of the toolbar from one instance: one set of RPCs and
 * subscriptions instead of one per region.
 */
export interface SessionHeaderProps {
	nameMount: HTMLElement | null;
	selectorsMount: HTMLElement | null;
	/** Items of the page, after those of the session in its menu. */
	extraMenuItems: () => MenuItem[];
}

// ── Helpers ──────────────────────────────────────────────────

function nextSessionKey(currentKey: string): string {
	const allSessions = sessionStore.sessions.value;
	const s = allSessions.find((x) => x.key === currentKey);
	if (s?.parentSessionKey) return s.parentSessionKey;
	const idx = allSessions.findIndex((x) => x.key === currentKey);
	if (idx >= 0 && idx + 1 < allSessions.length) return allSessions[idx + 1].key;
	if (idx > 0) return allSessions[idx - 1].key;
	return "main";
}

function buildShareUrl(payload: SharePayload): string {
	let url = `${window.location.origin}${payload.path}`;
	if (payload.accessKey) {
		url += `?k=${encodeURIComponent(payload.accessKey)}`;
	}
	return url;
}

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

async function copyShareUrl(url: string, visibility: string): Promise<void> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(url);
			showToast(t("sessions:share.linkCopied"), "success");
			return;
		}
	} catch (_err) {
		// Clipboard APIs can fail on some browsers/permissions.
	}
	await shareLinkDialog(url, visibility);
}

// ── Component ────────────────────────────────────────────────

export function SessionHeader({ nameMount, selectorsMount, extraMenuItems }: SessionHeaderProps): VNode {
	const { t: sessionT } = useTranslation("sessions");
	const session = sessionStore.activeSession.value;
	const sessionDataVersion = session?.dataVersion.value || 0;
	const currentKey = sessionStore.activeSessionKey.value;
	const gonAgentsPayload = parseAgentsListPayload(gon.get("agents") as never);
	const initialAgentOptions: AgentOption[] = Array.isArray(gonAgentsPayload?.agents)
		? (gonAgentsPayload.agents as AgentOption[])
		: [];
	const initialDefaultAgentId = typeof gonAgentsPayload?.defaultId === "string" ? gonAgentsPayload.defaultId : "main";

	const [renaming, setRenaming] = useState(false);
	const [clearing, setClearing] = useState(false);
	const [savingMarkdown, setSavingMarkdown] = useState(false);
	const [switchingAgent, setSwitchingAgent] = useState(false);
	const [agentOptions, setAgentOptions] = useState<AgentOption[]>(initialAgentOptions);
	const [defaultAgentId, setDefaultAgentId] = useState(initialDefaultAgentId);
	const [agentOptionsLoaded, setAgentOptionsLoaded] = useState(initialAgentOptions.length > 0);
	const [nodeOptions, setNodeOptions] = useState<NodeInfo[]>([]);
	const [switchingNode, setSwitchingNode] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const fullName = session ? sessionDisplayName(session) : currentKey;
	const displayName = fullName.length > 20 ? `${fullName.slice(0, 20)}\u2026` : fullName;

	const isMain = currentKey === "main";
	const isCron = currentKey.startsWith("cron:");
	const canRename = !(isMain || isCron);
	const canArchive = !!session && isArchivableSession(session.toMeta());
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

	const startRename = useCallback(() => {
		if (!canRename) return;
		setRenaming(true);
	}, [canRename]);

	// Populate, focus, and select the rename input synchronously after
	// render (useLayoutEffect) so there is no rAF race with Playwright
	// or other async interactions that could blur the input.
	useLayoutEffect(() => {
		if (renaming && inputRef.current) {
			inputRef.current.value = fullName;
			inputRef.current.focus();
			inputRef.current.select();
		}
	}, [renaming, fullName]);

	const commitRename = useCallback(() => {
		if (!inputRef.current) return;
		const val = inputRef.current.value.trim() || "";
		setRenaming(false);
		if (val && val !== fullName) {
			sendRpc("sessions.patch", { key: currentKey, label: val }).then((res) => {
				if (res?.ok) fetchSessions();
			});
		}
	}, [currentKey, fullName]);

	const onKeyDown = useCallback(
		(e: KeyboardEvent) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				commitRename();
			}
			if (e.key === "Escape") {
				setRenaming(false);
			}
		},
		[commitRename],
	);

	const [generatingTitle, setGeneratingTitle] = useState(false);
	const onGenerateTitle = useCallback(() => {
		setGeneratingTitle(true);
		sendRpc<{ label?: string }>("sessions.generate_title", { key: currentKey })
			.then((res) => {
				if (!res?.ok) {
					showToast(res?.error?.message || sessionT("header.generateTitleFailed"), "error");
					return;
				}
				fetchSessions();
			})
			.finally(() => setGeneratingTitle(false));
	}, [currentKey]);

	const onFork = useCallback(() => {
		sendRpc<{ sessionKey?: string }>("sessions.fork", { key: currentKey }).then((res) => {
			if (res?.ok && res.payload?.sessionKey) {
				fetchSessions();
				switchSession(res.payload.sessionKey);
			}
		});
	}, [currentKey]);

	const onDelete = useCallback(() => {
		const currentSession = sessionStore.getByKey(currentKey);
		const msgCount = currentSession ? currentSession.messageCount || 0 : 0;
		const nextKey = nextSessionKey(currentKey);
		const applyDeletedState = (): void => {
			removeSessionFromClientState(currentKey, { nextKey });
			switchSession(nextKey);
		};
		const runDelete = (force: boolean): void => {
			const request: Record<string, unknown> = { key: currentKey };
			if (force) request.force = true;
			sendRpc("sessions.delete", request).then((res) => {
				const err = res?.error?.message || (typeof res?.error === "string" ? String(res.error) : "") || "";
				if (res && !res.ok && typeof err === "string" && err.indexOf("uncommitted changes") !== -1) {
					fetchSessions();
					confirmAction({
						title: sessionT("header.deleteWorktreeConfirm"),
						confirmLabel: t("common:actions.delete"),
						tone: "danger",
					}).then((yes) => {
						if (!yes) return;
						runDelete(true);
					});
					return;
				}
				if (res && !res.ok) {
					showToast(err || sessionT("header.deleteFailed"), "error");
					fetchSessions();
					return;
				}
				applyDeletedState();
				fetchSessions();
			});
		};
		const isUnmodifiedFork = currentSession && currentSession.forkPoint != null && msgCount <= currentSession.forkPoint;
		if (msgCount > 0 && !isUnmodifiedFork) {
			confirmAction({
				title: sessionT("header.deleteConfirm"),
				confirmLabel: t("common:actions.delete"),
				tone: "danger",
			}).then((yes) => {
				if (yes) runDelete(false);
			});
		} else {
			runDelete(false);
		}
	}, [currentKey, sessionDataVersion]);

	const onClear = useCallback(() => {
		if (clearing) return;
		setClearing(true);
		clearActiveSession().finally(() => {
			setClearing(false);
		});
	}, [clearing]);

	const shareSnapshot = useCallback(
		async (visibility: string) => {
			const res = await sendRpc<SharePayload>("sessions.share.create", { key: currentKey, visibility });
			if (!(res?.ok && res.payload?.path)) {
				showToast((res?.error as { message?: string })?.message || sessionT("share.createFailed"), "error");
				return;
			}

			const url = buildShareUrl(res.payload);
			clearSessionHistoryCache(currentKey);
			switchSession(currentKey);
			fetchSessions();

			await copyShareUrl(url, visibility);

			if (visibility === "private") {
				showToast(sessionT("share.privateNotice"), "success");
			}
		},
		[currentKey],
	);

	const onShare = useCallback(() => {
		shareVisibilityDialog().then((visibility) => {
			if (!visibility) return;
			void shareSnapshot(visibility);
		});
	}, [shareSnapshot]);

	const onSaveMarkdown = useCallback(() => {
		if (savingMarkdown) return;
		setSavingMarkdown(true);
		saveSessionAsMarkdown(currentKey, fullName)
			.then(() => showToast(sessionT("header.markdownSaved"), "success"))
			.catch((error: unknown) => {
				const message = error instanceof Error ? error.message : sessionT("header.markdownSaveFailed");
				showToast(message, "error");
			})
			.finally(() => setSavingMarkdown(false));
	}, [currentKey, fullName, savingMarkdown]);

	const onArchive = useCallback(() => {
		if (!(session && canArchive)) return;
		const nextArchived = !session.archived;
		sendRpc("sessions.patch", { key: currentKey, archived: nextArchived }).then((res) => {
			if (!res?.ok) {
				showToast((res?.error as { message?: string })?.message || sessionT("header.archiveFailed"), "error");
				return;
			}
			if (session) {
				session.archived = nextArchived;
				session.dataVersion.value++;
			}
			if (nextArchived && sessionStore.sessionListView.value !== "archived") {
				switchSession("main");
			}
			fetchSessions();
		});
	}, [canArchive, currentKey, session]);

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
					showToast((res?.error as { message?: string })?.message || sessionT("header.releaseFailed"), "error");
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
			sendRpc("agents.set_session", {
				session_key: currentKey,
				agent_id: nextAgentId,
			})
				.then((res) => {
					if (!res?.ok) {
						showToast((res?.error as { message?: string })?.message || sessionT("header.agentSwitchFailed"), "error");
						return;
					}
					const currentSession = sessionStore.getByKey(currentKey);
					if (currentSession) {
						currentSession.agent_id = nextAgentId;
						currentSession.dataVersion.value++;
					}
					fetchSessions();
				})
				.finally(() => {
					setSwitchingAgent(false);
				});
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
						showToast((res?.error as { message?: string })?.message || sessionT("header.nodeSwitchFailed"), "error");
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
		const fallbackLabel = currentNodeId.startsWith("ssh:") ? `SSH: ${currentNodeId.slice(4)}` : `node:${currentNodeId}`;
		nodeSelectOptions = [
			{
				value: currentNodeId,
				label: switchingNode ? sessionT("header.switching") : fallbackLabel,
			},
			...nodeSelectOptions,
		];
	}

	const sessionMenu = (): MenuSpec => {
		const items: MenuItem[] = [];
		if (canRename) {
			items.push({
				id: "rename",
				label: sessionT("header.renameSessionTooltip"),
				icon: "icon-code",
				onSelect: startRename,
			});
			items.push({
				id: "auto-title",
				label: sessionT("header.autoTitle"),
				icon: "icon-sparkles",
				disabled: generatingTitle,
				title: sessionT("header.generateTitleTooltip"),
				onSelect: onGenerateTitle,
			});
		}
		if (!isCron)
			items.push({ id: "fork", label: sessionT("header.forkTooltip"), icon: "icon-layers", onSelect: onFork });
		if (!isCron)
			items.push({ id: "share", label: sessionT("header.shareTooltip"), icon: "icon-share", onSelect: onShare });
		items.push({
			id: "markdown",
			label: sessionT("header.saveMarkdownTooltip"),
			icon: "icon-document",
			disabled: savingMarkdown,
			onSelect: onSaveMarkdown,
		});
		if (canArchive) {
			items.push({
				id: "archive",
				label: session?.archived ? sessionT("header.unarchiveTooltip") : sessionT("header.archiveTooltip"),
				icon: "icon-layers",
				onSelect: onArchive,
			});
		}
		if (canUnbindChannel) {
			items.push({
				id: "unbind",
				label: sessionT("header.releaseChannel"),
				icon: "icon-link",
				disabled: unbinding,
				title: boundChannelLabel
					? sessionT("header.attachedToNamedChannel", { channel: boundChannelLabel })
					: sessionT("header.attachedToChannel"),
				onSelect: onUnbindChannel,
			});
		}
		if (isMain)
			items.push({
				id: "clear",
				label: sessionT("header.clearTooltip"),
				icon: "icon-retry",
				disabled: clearing,
				onSelect: onClear,
			});
		items.push({
			id: "delete",
			label: sessionT("header.deleteTooltip"),
			icon: "icon-x-circle",
			danger: true,
			separatorBefore: true,
			onSelect: onDelete,
		});
		const extra = extraMenuItems();
		if (extra.length) items.push({ ...extra[0], separatorBefore: true }, ...extra.slice(1));
		// The toolbar of a phone has no room for the picker.
		if (shouldShowNodePicker && isPhone()) {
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
		return { label: fullName || t("chat:ctx.sec.session"), items };
	};

	return (
		<>
			{nameMount
				? createPortal(
						<div className="flex items-center gap-1 min-w-0">
							<SessionAgent
								agentId={currentAgentId}
								name={agentDisplayName(currentAgentId)}
								agents={agentOptions}
								defaultAgentId={defaultAgentId}
								canSwitch={canSwitchAgent}
								switching={switchingAgent}
								onSelect={onAgentChange}
							/>
							<span className="shrink-0 text-ink-faint" aria-hidden="true">
								/
							</span>
							{renaming ? (
								<input
									ref={inputRef}
									className="chat-session-rename-input"
									onBlur={commitRename}
									onKeyDown={onKeyDown}
								/>
							) : (
								<div className="session-title-stack">
									<MenuButton
										bare
										className="session-title-btn"
										label={t("chat:a11y.sessionActions")}
										getMenu={sessionMenu}
									>
										<span
											className="chat-session-name min-w-0 truncate"
											style={{ cursor: canRename ? "pointer" : "default" }}
										>
											{displayName}
										</span>
										<span className="icon icon-sm icon-chevron-down shrink-0" aria-hidden="true" />
									</MenuButton>
								</div>
							)}
						</div>,
						nameMount,
					)
				: null}
			{selectorsMount
				? createPortal(
						<div className="hidden md:flex items-center gap-2">
							{shouldShowNodePicker && (
								<Combobox
									chip="default"
									icon="server"
									aria-label={sessionT("header.sessionNode")}
									options={nodeSelectOptions}
									value={currentNodeId}
									onChange={onNodeChange}
									disabled={switchingNode}
								/>
							)}
						</div>,
						selectorsMount,
					)
				: null}
		</>
	);
}
