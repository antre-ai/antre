// ── Session list of the sidebar ─────────────────────────────

import { Fragment, type RefObject, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { agentDisplayName } from "../helpers";
import { t, useTranslation } from "../i18n";
import { quotaWaitChipText, quotaWaitShortText } from "../pages/chat/quota-wait";
import { currentPrefix, navigate, sessionPath } from "../router";
import { switchSession } from "../sessions";
import {
	branchFilter,
	editingGroupId,
	groupOf,
	PINNED,
	pinnedSessionKeys,
	SESSION_DRAG_TYPE,
	sessionGroups,
	sessionPlacements,
	statusFilter,
	UNGROUPED,
} from "../sessions/organization";
import { useRowFocus } from "../sessions/row-focus";
import { type ChildCounts, rowSlot, type SlotKind } from "../sessions/row-status";
import { pendingDeleteKeys, renameSession, renamingSessionKey } from "../sessions/session-actions";
import { sessionDisplayName } from "../sessions/session-label";
import { sessionMenu } from "../sessions/session-menu";
import { formatSessionTimestamp, millisecondsUntilNextLocalDay } from "../sessions/session-time";
import { pendingApprovals } from "../stores/approval-store";
import {
	ALL_AGENTS,
	ANTRE_ONLY,
	agentsWithSessions,
	matchesAgentFilter,
	sessionAgentFilter,
	sessionAgentName,
	setSessionAgentFilter,
} from "../stores/external-agents-store";
import { sessionHasPendingQuestion } from "../stores/question-store";
import { rowOf } from "../stores/session-row-store";
import { compareSessionOrder, type Session, sessionStore } from "../stores/session-store";
import { ChannelType } from "../types";
import { ApiKeySections, groupByApiKey } from "./ApiKeySections";
import { SessionSecondLine, SessionStateSlot, SessionUnreadCount } from "./SessionRow";
import {
	dropHandler,
	GroupNameInput,
	matchesFilters,
	NoFilteredSession,
	SessionFilters,
	SessionSection,
} from "./SessionSections";
import { SessionTree } from "./SessionTree";
import {
	archivedQuery,
	isCronSession,
	matchesArchivedQuery,
	SessionViewButtons,
	SessionViewEmpty,
	SessionViewHeader,
} from "./SessionViews";
import { Badge } from "./ui/Badge";
import { BrandIcon } from "./ui/BrandIcon";
import { ChipButton } from "./ui/Chip";
import { Icon } from "./ui/Icon";
import { InlineEdit } from "./ui/InlineEdit";
import { contextMenuTrigger, MenuButton } from "./ui/Menu";
import { tipAttributes } from "./ui/Tooltip";

function channelSessionType(s: Session): ChannelType | null {
	const key = s.key || "";
	if (key.startsWith(`${ChannelType.Telegram}:`)) return ChannelType.Telegram;
	if (key.startsWith(`${ChannelType.MsTeams}:`)) return ChannelType.MsTeams;
	if (key.startsWith(`${ChannelType.Discord}:`)) return ChannelType.Discord;
	if (key.startsWith(`${ChannelType.Slack}:`)) return ChannelType.Slack;
	if (key.startsWith(`${ChannelType.Matrix}:`)) return ChannelType.Matrix;
	const binding = s.channelBinding || null;
	if (!binding) return null;
	try {
		const parsed = typeof binding === "string" ? JSON.parse(binding) : binding;
		return (parsed.channel_type as ChannelType) || null;
	} catch (_e) {
		return null;
	}
}

// ── Origin icon (cron, channel) ─────────────────────────────

const CHANNEL_NAMES: Partial<Record<ChannelType, string>> = {
	[ChannelType.Telegram]: "Telegram",
	[ChannelType.MsTeams]: "Microsoft Teams",
	[ChannelType.Discord]: "Discord",
	[ChannelType.Slack]: "Slack",
	[ChannelType.Matrix]: "Matrix",
};

/**
 * Only an icon that says where the session comes from: a cron job or a
 * channel. Plain chats and sub-sessions have none, their place says it.
 */
function SessionOriginIcon({ session }: { session: Session }): VNode | null {
	if ((session.key || "").startsWith("cron:")) {
		const label = t("sessions:row.cron");
		return (
			<span className="session-icon" role="img" aria-label={label} {...tipAttributes(label, label)}>
				<Icon name="clock" size="sm" />
			</span>
		);
	}
	const type = channelSessionType(session);
	const channel = type && CHANNEL_NAMES[type];
	if (!channel) return null;
	const label = session.activeChannel
		? t("sessions:list.channelActive", { channel })
		: t("sessions:list.channelInactive", { channel });
	return (
		<span
			className={`session-icon ${session.activeChannel ? "session-icon--channel" : "session-icon--inactive"}`}
			role="img"
			aria-label={label}
			{...tipAttributes(label, label)}
		>
			<BrandIcon name={type} size="sm" />
		</span>
	);
}

interface KeyMap {
	[key: string]: Session;
}

interface SessionItemProps {
	session: Session;
	activeKey: string;
	depth: number;
	keyMap: KeyMap;
	nowMs: number;
	refreshing: boolean;
	/** Sessions nested under this one, at any depth, and how many run. */
	descendants: ChildCounts;
	expanded: boolean;
	/** Shown only because a session under it matches the filters. */
	context?: boolean;
	/** Drawn inside its agent's section of the sidebar. */
	inAgentSection?: boolean;
}

interface SessionRenameInputProps {
	session: Session;
	row: RefObject<HTMLElement | null>;
}

function SessionRenameInput({ session, row }: SessionRenameInputProps): VNode {
	const close = (): void => {
		if (renamingSessionKey.value === session.key) renamingSessionKey.value = null;
	};
	return (
		<InlineEdit
			value={session.label || ""}
			label={t("sessions:list.sessionName")}
			returnFocus={row}
			onCancel={close}
			onCommit={async (name) => {
				// A refused name stays in the field, to be tried again.
				if (await renameSession(session.key, name)) close();
			}}
		/>
	);
}

function SessionItem({
	session,
	activeKey,
	depth,
	keyMap,
	nowMs,
	refreshing,
	descendants,
	expanded,
	context = false,
	inAgentSection = false,
}: SessionItemProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const { t: agentsT } = useTranslation("agents");
	const isBranch = depth > 0;
	const active = session.key === activeKey;
	// Read per-session signals — auto-subscribes for re-render.
	// dataVersion triggers re-render when plain properties (updatedAt, label)
	// change.
	const replying = session.replying.value;
	void session.dataVersion.value;
	const row = rowOf(session.key);
	// badgeCount is reactive: messages beyond what we last saw are unread.
	const badge = session.badgeCount.value;
	const unreadReplies = active ? 0 : row.unreadReplies;
	const unread =
		session.localUnread.value || (!active && (badge > (session.lastSeenMessageCount || 0) || unreadReplies > 0));
	const approval = pendingApprovals.value.find((a) => a.sessionKey === session.key) || null;
	const running = replying || refreshing || row.activity.running;
	const quotaWait = replying ? null : session.quotaWait.value;
	const quotaWaitText = quotaWait ? quotaWaitShortText(quotaWait) : undefined;
	const pinned = chatT("a11y.pinned");
	const slotLabels: Partial<Record<SlotKind, string>> = {
		quotaWait: quotaWaitText,
		approval: approval ? undefined : t("sessions:row.awaitingAnswer"),
	};
	const slot = rowSlot({
		awaitingApproval: approval !== null || sessionHasPendingQuestion(session.key),
		quotaWait: quotaWait !== null,
		running,
		error: row.activity.error,
		unread,
	});

	let className = "session-item";
	if (active) className += " active";
	if (unread) className += " unread";
	if (slot === "quotaWait") className += " quota-wait";
	else if (running) className += " replying";
	if (refreshing) className += " loading";
	if (context) className += " filtered-context";

	const style = isBranch ? { paddingLeft: `${10 + depth * 18}px` } : {};

	const ts = session.updatedAt || 0;
	const agentId = session.agent_id || "main";
	// The badge only says something the row's place does not: under a parent
	// of another agent, or outside the per-agent sections.
	const parentAgentId = session.parentSessionKey ? keyMap[session.parentSessionKey]?.agent_id || "main" : null;
	const showAgentBadge = parentAgentId ? parentAgentId !== agentId : !inAgentSection && agentId !== "main";
	const agentName = agentDisplayName(agentId);
	const codingAgent = sessionAgentName(session);

	const href = sessionPath(session.key);

	function onClick(event: MouseEvent): void {
		if (event.defaultPrevented) return;
		if (event.button !== 0) return;
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		if (currentPrefix === "/chats") {
			switchSession(session.key);
		} else {
			navigate(href);
		}
	}

	function onToggle(event: MouseEvent): void {
		// The toggle sits inside the session link: keep the click from opening it.
		event.preventDefault();
		event.stopPropagation();
		sessionStore.toggleSessionExpanded(session.key);
	}

	const renaming = renamingSessionKey.value === session.key;
	const trigger = contextMenuTrigger(() => sessionMenu(session));
	const link = useRef<HTMLAnchorElement>(null);
	useRowFocus(link, session.key);
	return (
		<a
			ref={link}
			href={href}
			className={className}
			data-session-key={session.key}
			data-row-slot={slot || undefined}
			style={style}
			onClick={onClick}
			draggable={!(isBranch || renaming)}
			onDragStart={(e) => {
				e.dataTransfer?.setData(SESSION_DRAG_TYPE, session.key);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
			}}
			{...trigger}
		>
			<div className="session-info">
				<div className="session-label">
					<SessionStateSlot kind={slot} sessionKey={session.key} label={slot ? slotLabels[slot] : undefined} />
					<SessionOriginIcon session={session} />
					{pinnedSessionKeys.value.has(session.key) ? (
						<span className="session-icon" role="img" aria-label={pinned} {...tipAttributes(pinned, pinned)}>
							<Icon name="pin" size="sm" />
						</span>
					) : null}
					{renaming ? (
						<SessionRenameInput session={session} row={link} />
					) : (
						<span data-label-text>{sessionDisplayName(session)}</span>
					)}
					{showAgentBadge && (
						<span className="session-agent-badge session-agent-badge--owner">
							<Badge size="sm" outline title={t("sessions:row.agent", { name: agentName })}>
								@{agentName}
							</Badge>
						</span>
					)}
					{codingAgent && (
						<span className="session-agent-badge">
							<Badge tone="accent" size="sm" outline title={agentsT("filter.badgeTitle", { name: codingAgent })}>
								{codingAgent}
							</Badge>
						</span>
					)}
					{unreadReplies > 0 ? (
						<SessionUnreadCount count={unreadReplies} />
					) : (
						ts > 0 && <span className="session-time">{formatSessionTimestamp(ts, nowMs)}</span>
					)}
					<span className="session-menu-btn">
						<MenuButton
							label={chatT("a11y.actionsFor", { name: sessionDisplayName(session) })}
							getMenu={() => sessionMenu(session)}
						/>
					</span>
				</div>
				<SessionSecondLine
					slot={slot}
					row={row}
					approvalCommand={approval?.command || null}
					worktreeBranch={session.worktree_branch || ""}
					children={descendants.total > 0 ? descendants : null}
					expanded={expanded}
					onToggle={onToggle}
					nextRunAtMs={row.nextRunAtMs}
					nowMs={nowMs}
					quotaWait={
						quotaWait ? { label: quotaWaitChipText(quotaWait), title: quotaWaitShortText(quotaWait) } : undefined
					}
				/>
			</div>
		</a>
	);
}

// ── Agent filter ────────────────────────────────────────────

/** Chips shown once some session runs on an external agent. */
function SessionAgentFilter(): VNode | null {
	const { t: agentsT } = useTranslation("agents");
	const agents = agentsWithSessions.value;
	const active = sessionAgentFilter.value;
	if (agents.length === 0) return null;
	const options = [
		{ id: ALL_AGENTS, name: agentsT("filter.all") },
		{ id: ANTRE_ONLY, name: agentsT("filter.antre") },
		...agents.map((agent) => ({ id: agent.identity, name: agent.name })),
	];
	return (
		<fieldset className="session-agent-filter" aria-label={agentsT("filter.label")}>
			{options.map((option) => (
				<ChipButton key={option.id} pressed={active === option.id} onClick={() => setSessionAgentFilter(option.id)}>
					{option.name}
				</ChipButton>
			))}
		</fieldset>
	);
}

// ── Sections ────────────────────────────────────────────────

interface OrganizedRootsProps {
	roots: Session[];
	pinned: Set<string>;
	activeKey: string;
	nowMs: number;
	renderTree: (session: Session, depth: number, inAgentSection?: boolean) => VNode;
	/** Gets the focus back once a new group is named. */
	newGroupButton: RefObject<HTMLButtonElement | null>;
	/** With a filter on, a section without a row would only say that something is hidden. */
	filtering: boolean;
}

/**
 * Pinned sessions, then each group, then the others by agent, project and
 * date, then the sessions each API key created that were not put elsewhere.
 */
function OrganizedRoots({
	roots,
	pinned,
	activeKey,
	nowMs,
	renderTree,
	newGroupButton,
	filtering,
}: OrganizedRootsProps): VNode {
	const { t: sessionsT } = useTranslation("sessions");
	const groups = sessionGroups.value;
	void sessionPlacements.value;
	const pinnedRoots = roots.filter((s) => pinned.has(s.key));
	const unpinned = roots.filter((s) => !pinned.has(s.key));
	const inGroup = (id: string | null): Session[] => unpinned.filter((s) => groupOf(s.key) === id);
	const unplaced = inGroup(null);
	const ungrouped = unplaced.filter((s) => s.apiKeyId === null);
	const apiKeyGroups = groupByApiKey(unplaced);
	const creating = editingGroupId.value === "new";
	const plain = groups.length === 0 && pinnedRoots.length === 0 && apiKeyGroups.length === 0 && !creating;
	const tree = <SessionTree sessions={ungrouped} pinned={pinned} nowMs={nowMs} renderTree={renderTree} />;
	if (filtering && roots.length === 0 && !creating) return <NoFilteredSession />;
	if (plain) return tree;
	return (
		<>
			{pinnedRoots.length > 0 && (
				<SessionSection
					id={PINNED}
					title={sessionsT("groups.pinned")}
					count={pinnedRoots.length}
					onDropSession={dropHandler(PINNED, pinned)}
				>
					{pinnedRoots.map((s) => renderTree(s, 0))}
				</SessionSection>
			)}
			{groups.map((group) => {
				const members = inGroup(group.id);
				if (filtering && members.length === 0) return null;
				return (
					<SessionSection
						key={group.id}
						id={group.id}
						title={group.name}
						count={members.length}
						group={group}
						onDropSession={dropHandler(group.id, pinned)}
					>
						{members.map((s) => renderTree(s, 0))}
					</SessionSection>
				);
			})}
			{creating && (
				<div className="session-section-header">
					<GroupNameInput returnFocus={newGroupButton} />
				</div>
			)}
			{filtering && ungrouped.length === 0 ? null : (
				<SessionSection
					id={UNGROUPED}
					title={sessionsT("groups.sessions")}
					count={ungrouped.length}
					onDropSession={dropHandler(UNGROUPED, pinned)}
				>
					{tree}
				</SessionSection>
			)}
			<ApiKeySections groups={apiKeyGroups} activeKey={activeKey} renderTree={renderTree} />
		</>
	);
}

/**
 * A session whose parent is filtered out still shows under it: the parent
 * comes back (appended to `shown`) as a dimmed context row, open on its
 * children. Returns the keys added that way.
 */
function addFilteredOutParents(shown: Session[], all: Session[], hidden: Set<string>): Set<string> {
	const contextKeys = new Set<string>();
	const shownKeys = new Set(shown.map((s) => s.key));
	const byKey = new Map(all.filter((s) => !hidden.has(s.key)).map((s) => [s.key, s]));
	for (const session of [...shown]) {
		let parentKey = session.parentSessionKey;
		while (parentKey && !shownKeys.has(parentKey)) {
			const parent = byKey.get(parentKey);
			if (!parent) break;
			shownKeys.add(parentKey);
			contextKeys.add(parentKey);
			shown.push(parent);
			parentKey = parent.parentSessionKey;
		}
	}
	return contextKeys;
}

export function SessionList(): VNode {
	const allSessions = sessionStore.sessions.value;
	const activeKey = sessionStore.activeSessionKey.value;
	const refreshingKey = sessionStore.refreshInProgressKey.value;
	const view = sessionStore.sessionListView.value;
	const query = archivedQuery.value;
	const expandedKeys = sessionStore.expandedSessionKeys.value;
	const [nowMs, setNowMs] = useState(Date.now);
	const newGroupButton = useRef<HTMLButtonElement>(null);

	// Session date buckets change at local midnight even when no session data
	// changes. Schedule the next boundary exactly and repeat after each rollover.
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout>;
		const scheduleNextDay = (): void => {
			const currentTime = Date.now();
			timer = setTimeout(() => {
				setNowMs(Date.now());
				scheduleNextDay();
			}, millisecondsUntilNextLocalDay(currentTime));
		};
		scheduleNextDay();
		return () => clearTimeout(timer);
	}, []);

	const pendingDelete = pendingDeleteKeys.value;
	const pinned = pinnedSessionKeys.value;
	// An answer of the server puts a tree where its last activity is, an event puts a session at its own
	// date: one order for both, or the rows jump from one to the other.
	let filtered = allSessions.filter((s) => !pendingDelete.has(s.key)).sort(compareSessionOrder);
	const agentFilter = sessionAgentFilter.value;
	const knownFilter =
		agentFilter === ALL_AGENTS ||
		agentFilter === ANTRE_ONLY ||
		agentsWithSessions.value.some((agent) => agent.identity === agentFilter);
	if (view === "sessions") {
		filtered = filtered.filter(
			(s) =>
				!(isCronSession(s) || s.archived) &&
				(!knownFilter || matchesAgentFilter(s, agentFilter) || s.key === activeKey) &&
				matchesFilters(s, activeKey),
		);
	} else if (view === "cron") {
		filtered = filtered.filter((s) => isCronSession(s) && !s.archived);
	} else {
		filtered = filtered.filter((s) => s.archived && matchesArchivedQuery(s, query));
	}

	const contextKeys =
		view === "sessions" ? addFilteredOutParents(filtered, allSessions, pendingDelete) : new Set<string>();

	// Build parent→children map for tree rendering
	const childrenMap: Record<string, Session[]> = {};
	const keyMap: KeyMap = {};
	filtered.forEach((s) => {
		keyMap[s.key] = s;
		if (s.parentSessionKey) {
			if (!childrenMap[s.parentSessionKey]) childrenMap[s.parentSessionKey] = [];
			childrenMap[s.parentSessionKey].push(s);
		}
	});
	// Pinned sessions first; the sort is stable, so each group keeps its order.
	const roots = filtered
		.filter((s) => !(s.parentSessionKey && keyMap[s.parentSessionKey]))
		.sort((a, b) => Number(pinned.has(b.key)) - Number(pinned.has(a.key)));

	// Keep the active session reachable: its ancestors stay open even when collapsed.
	const activeAncestors = new Set<string>();
	for (let parent = keyMap[activeKey]?.parentSessionKey; parent && keyMap[parent]; ) {
		if (activeAncestors.has(parent)) break;
		activeAncestors.add(parent);
		parent = keyMap[parent].parentSessionKey;
	}

	const descendantCounts: Record<string, ChildCounts> = {};
	const isRunning = (child: Session): boolean => child.replying.value || rowOf(child.key).activity.running;
	function countDescendants(key: string, seen: Set<string>): ChildCounts {
		if (descendantCounts[key] !== undefined) return descendantCounts[key];
		const counts: ChildCounts = { total: 0, running: 0 };
		for (const child of childrenMap[key] || []) {
			if (seen.has(child.key)) continue;
			seen.add(child.key);
			const below = countDescendants(child.key, seen);
			counts.total += 1 + below.total;
			counts.running += (isRunning(child) ? 1 : 0) + below.running;
		}
		descendantCounts[key] = counts;
		return counts;
	}

	function renderTree(session: Session, depth: number, inAgentSection = false): VNode {
		const children = childrenMap[session.key] || [];
		const descendants = countDescendants(session.key, new Set([session.key]));
		const expanded = expandedKeys.has(session.key) || activeAncestors.has(session.key) || contextKeys.has(session.key);
		return (
			<Fragment key={session.key}>
				<SessionItem
					session={session}
					activeKey={activeKey}
					depth={depth}
					keyMap={keyMap}
					nowMs={nowMs}
					refreshing={session.key === refreshingKey}
					descendants={descendants}
					expanded={expanded}
					context={contextKeys.has(session.key)}
					inAgentSection={inAgentSection}
				/>
				{expanded && children.map((child) => renderTree(child, depth + 1, inAgentSection))}
			</Fragment>
		);
	}

	if (view !== "sessions") {
		return (
			<div>
				<SessionViewHeader view={view} count={filtered.length} />
				{roots.length > 0 ? roots.map((s) => renderTree(s, 0)) : <SessionViewEmpty view={view} />}
			</div>
		);
	}
	const visible = allSessions.filter((s) => !pendingDelete.has(s.key));
	const everyday = visible.filter((s) => !(isCronSession(s) || s.archived));
	return (
		<div>
			<SessionAgentFilter />
			<SessionFilters sessions={everyday} newGroupButton={newGroupButton}>
				<SessionViewButtons sessions={visible} activeKey={activeKey} />
			</SessionFilters>
			<OrganizedRoots
				roots={roots}
				pinned={pinned}
				activeKey={activeKey}
				nowMs={nowMs}
				renderTree={renderTree}
				newGroupButton={newGroupButton}
				filtering={
					statusFilter.value !== "all" || branchFilter.value !== "" || (knownFilter && agentFilter !== ALL_AGENTS)
				}
			/>
		</div>
	);
}
