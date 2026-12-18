// ── SessionList Preact component ─────���───────────────────────
//
// Replaces the imperative renderSessionList() with a reactive Preact
// component that auto-rerenders from sessionStore signals.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { agentDisplayName } from "../helpers";
import { t, useTranslation } from "../i18n";
import {
	makeBranchIcon,
	makeChatIcon,
	makeCronIcon,
	makeDiscordIcon,
	makeMatrixIcon,
	makeProjectIcon,
	makeSlackIcon,
	makeTeamsIcon,
	makeTelegramIcon,
} from "../icons";
import { currentPrefix, navigate, sessionPath } from "../router";
import { switchSession } from "../sessions";
import {
	editingGroupId,
	groupOf,
	PINNED,
	pinnedSessionKeys,
	SESSION_DRAG_TYPE,
	sessionGroups,
	sessionPlacements,
	UNGROUPED,
} from "../sessions/organization";
import { pendingDeleteKeys, renameSession, renamingSessionKey } from "../sessions/session-actions";
import { sessionDisplayName } from "../sessions/session-label";
import { sessionMenu } from "../sessions/session-menu";
import { sessionHasPendingApproval } from "../stores/approval-store";
import {
	ALL_AGENTS,
	ANTRE_ONLY,
	agentsWithSessions,
	matchesAgentFilter,
	sessionAgentFilter,
	sessionAgentName,
	setSessionAgentFilter,
} from "../stores/external-agents-store";
import * as projectStore from "../stores/project-store";
import { type Session, sessionStore } from "../stores/session-store";
import { ChannelType } from "../types";
import { ApiKeySections, groupByApiKey } from "./ApiKeySections";
import { contextMenuTrigger, MenuButton } from "./ContextMenu";
import { dropHandler, GroupNameInput, matchesFilters, SessionFilters, SessionSection } from "./SessionSections";
import { SessionTree } from "./SessionTree";
import {
	archivedQuery,
	isCronSession,
	matchesArchivedQuery,
	SessionViewButtons,
	SessionViewEmpty,
	SessionViewHeader,
} from "./SessionViews";

// ── Braille spinner ───────────��─────────────────────────────
const spinnerFrames: string[] = [
	"\u280B",
	"\u2819",
	"\u2839",
	"\u2838",
	"\u283C",
	"\u2834",
	"\u2826",
	"\u2827",
	"\u2807",
	"\u280F",
];

// ── Helpers ─────────���────────────────────────────────────────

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

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function startOfLocalDay(date: Date): number {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function millisecondsUntilNextLocalDay(nowMs: number): number {
	const now = new Date(nowMs);
	const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	return Math.max(0, nextDay.getTime() - nowMs);
}

export function formatSessionTimestamp(epochMs: number, nowMs = Date.now()): string {
	const date = new Date(epochMs);
	const now = new Date(nowMs);
	if (!(Number.isFinite(date.getTime()) && Number.isFinite(now.getTime()))) return "";

	const daysAgo = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / MILLISECONDS_PER_DAY);
	if (daysAgo === 0) {
		return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
	}
	if (daysAgo === 1) {
		return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-1, "day");
	}
	if (daysAgo > 1 && daysAgo < 7) {
		return date.toLocaleDateString(undefined, { weekday: "long" });
	}

	return date.toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	});
}

// ── Icon component (renders SVG icon into a ref) ────────────

interface SessionIconProps {
	session: Session;
	isBranch: boolean;
	unread: boolean;
}

function SessionIcon({ session, isBranch, unread }: SessionIconProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const iconRef = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (!iconRef.current) return;
		iconRef.current.textContent = "";
		const key = session.key || "";
		let icon: SVGElement | HTMLElement;
		const channelType = channelSessionType(session);
		if (isBranch) icon = makeBranchIcon();
		else if (key.startsWith("cron:")) icon = makeCronIcon();
		else if (channelType === ChannelType.Telegram) icon = makeTelegramIcon();
		else if (channelType === ChannelType.MsTeams) icon = makeTeamsIcon();
		else if (channelType === ChannelType.Discord) icon = makeDiscordIcon();
		else if (channelType === ChannelType.Slack) icon = makeSlackIcon();
		else if (channelType === ChannelType.Matrix) icon = makeMatrixIcon();
		else icon = makeChatIcon();
		iconRef.current.appendChild(icon);
	}, [session.key, isBranch]);

	const channelType = channelSessionType(session);
	const channelBound = Boolean(channelType);
	const iconStyle: Record<string, string> = {};
	if (channelBound) {
		iconStyle.color = session.activeChannel ? "var(--accent)" : "var(--muted)";
		iconStyle.opacity = session.activeChannel ? "1" : "0.5";
	} else {
		iconStyle.color = "var(--muted)";
	}
	const channelLabel =
		channelType === ChannelType.MsTeams
			? "Microsoft Teams"
			: channelType === ChannelType.Discord
				? "Discord"
				: channelType === ChannelType.Slack
					? "Slack"
					: channelType === ChannelType.Matrix
						? "Matrix"
						: "Telegram";
	const title = channelBound
		? session.activeChannel
			? t("sessions:list.channelActive", { channel: channelLabel })
			: t("sessions:list.channelInactive", { channel: channelLabel })
		: "";

	const awaitingApproval = sessionHasPendingApproval(session.key);

	return (
		<span className="session-icon relative" style={iconStyle} title={title}>
			<span ref={iconRef} />
			<span className="session-spinner" />
			{awaitingApproval && (
				<span
					className="session-approval-dot absolute -top-0.5 -left-0.5 w-2 h-2 rounded-full bg-[var(--warn)]"
					data-session-approval={session.key}
					title={t("sessions:list.waitingApproval")}
				/>
			)}
			{unread && (
				<span
					className="session-unread-dot"
					data-session-key={session.key}
					role="img"
					aria-label={chatT("a11y.unread")}
					title={chatT("a11y.unread")}
				/>
			)}
		</span>
	);
}

// ── Session meta (fork, worktree, project) ──────────────────

interface SessionMetaProps {
	session: Session;
}

function SessionMeta({ session }: SessionMetaProps): VNode {
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!ref.current) return;
		ref.current.textContent = "";

		const parts: string[] = [];
		if (session.forkPoint != null) parts.push(`fork@${session.forkPoint}`);
		const branch = session.worktree_branch || "";
		if (branch) parts.push(`\u2387 ${branch}`);

		const projId = session.projectId || "";
		const proj = projId ? projectStore.getById(projId) : null;

		if (parts.length === 0 && !proj) return;

		ref.current.textContent = parts.join(" \u00b7 ");
		if (proj) {
			if (parts.length > 0) ref.current.appendChild(document.createTextNode(" \u00b7 "));
			const icon = makeProjectIcon();
			icon.style.display = "inline";
			icon.style.verticalAlign = "-1px";
			icon.style.marginRight = "2px";
			icon.style.opacity = "0.7";
			ref.current.appendChild(icon);
			ref.current.appendChild(document.createTextNode((proj.label as string) || proj.id));
		}
	}, [session.projectId, session.forkPoint, session.worktree_branch]);

	return <div className="session-meta" data-session-key={session.key} ref={ref} />;
}

// ── SessionItem component ───────────���───────────────────────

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
	/** Number of sessions nested under this one, at any depth. */
	descendantCount: number;
	expanded: boolean;
	/** Shown only because a session under it matches the filters. */
	context?: boolean;
	/** Drawn inside its agent's section of the sidebar. */
	inAgentSection?: boolean;
}

function SessionRenameInput({ session }: { session: Session }): VNode {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		ref.current?.focus();
		ref.current?.select();
	}, []);
	const finish = (commit: boolean): void => {
		const value = ref.current?.value || "";
		renamingSessionKey.value = null;
		if (commit && value.trim() && value.trim() !== session.label) void renameSession(session.key, value);
	};
	return (
		<input
			ref={ref}
			className="session-rename-input min-w-0 flex-1 text-xs bg-raised-2 border border-line rounded px-1 text-ink"
			aria-label={t("sessions:list.sessionName")}
			defaultValue={session.label || ""}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
			}}
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key === "Enter") finish(true);
				else if (e.key === "Escape") finish(false);
			}}
			onBlur={() => finish(true)}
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
	descendantCount,
	expanded,
	context = false,
	inAgentSection = false,
}: SessionItemProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const { t: agentsT } = useTranslation("agents");
	const isBranch = depth > 0;
	const active = session.key === activeKey;
	// Read per-session signals — auto-subscribes for re-render.
	// dataVersion triggers re-render when plain properties (preview,
	// updatedAt, label) change.
	const replying = session.replying.value;
	void session.dataVersion.value;
	// Unread tint: true when not viewing this session and there are messages
	// beyond what we last saw (badgeCount is reactive, triggers re-render).
	const badge = session.badgeCount.value;
	const unread = session.localUnread.value || (!active && badge > (session.lastSeenMessageCount || 0));

	let className = "session-item";
	if (active) className += " active";
	if (unread) className += " unread";
	if (replying) className += " replying";
	if (refreshing) className += " loading";
	if (context) className += " filtered-context";

	const style = isBranch ? { paddingLeft: `${12 + depth * 16}px` } : {};

	const rawPreview = session.preview || "";
	const parentPreview =
		session.parentSessionKey && keyMap[session.parentSessionKey] ? keyMap[session.parentSessionKey].preview || "" : "";
	const preview = rawPreview && rawPreview === parentPreview ? "" : rawPreview;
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

	return (
		<a
			href={href}
			className={className}
			data-session-key={session.key}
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
					{descendantCount > 0 && (
						<button
							type="button"
							className="session-toggle"
							aria-expanded={expanded}
							aria-label={expanded ? t("sessions:list.collapse") : t("sessions:list.expand")}
							title={t("sessions:list.subSessions", { count: descendantCount })}
							onClick={onToggle}
						>
							<span className="icon icon-sm icon-chevron-right session-toggle-chevron" aria-hidden="true" />
						</button>
					)}
					<SessionIcon session={session} isBranch={isBranch} unread={unread} />
					{pinnedSessionKeys.value.has(session.key) ? (
						<span
							className="icon icon-xs icon-list-plus text-ink-muted"
							title={chatT("a11y.pinned")}
							aria-hidden="true"
						/>
					) : null}
					{renaming ? (
						<SessionRenameInput session={session} />
					) : (
						<span data-label-text>{sessionDisplayName(session)}</span>
					)}
					{showAgentBadge && (
						<span
							className="text-[10px] text-[var(--muted)] border border-[var(--border)] rounded px-1 py-0 ml-1"
							title={`Agent: ${agentName}`}
						>
							@{agentName}
						</span>
					)}
					{codingAgent && (
						<span className="session-agent-badge" title={agentsT("filter.badgeTitle", { name: codingAgent })}>
							{codingAgent}
						</span>
					)}
					{descendantCount > 0 && (
						<span className="session-subcount" title={t("sessions:list.subSessions", { count: descendantCount })}>
							<span className="icon icon-xs icon-git-fork" aria-hidden="true" />
							{descendantCount}
						</span>
					)}
					{ts > 0 && (
						<span className="session-time" title={new Date(ts).toLocaleString()}>
							{formatSessionTimestamp(ts, nowMs)}
						</span>
					)}
					<MenuButton
						className="session-menu-btn"
						label={chatT("a11y.actionsFor", { name: sessionDisplayName(session) })}
						getMenu={() => sessionMenu(session)}
					/>
				</div>
				{preview && <div className="session-preview">{preview}</div>}
				<SessionMeta session={session} />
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
				<button
					key={option.id}
					type="button"
					className="session-agent-filter-chip"
					aria-pressed={active === option.id}
					onClick={() => setSessionAgentFilter(option.id)}
				>
					{option.name}
				</button>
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
}

/**
 * Pinned sessions, then each group, then the others by agent, project and
 * date, then the sessions each API key created that were not put elsewhere.
 */
function OrganizedRoots({ roots, pinned, activeKey, nowMs, renderTree }: OrganizedRootsProps): VNode {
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
					<GroupNameInput />
				</div>
			)}
			<SessionSection
				id={UNGROUPED}
				title={sessionsT("groups.sessions")}
				count={ungrouped.length}
				onDropSession={dropHandler(UNGROUPED, pinned)}
			>
				{tree}
			</SessionSection>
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

// ── SessionList component ──────────────────���────────────────
export function SessionList(): VNode {
	const allSessions = sessionStore.sessions.value;
	const activeKey = sessionStore.activeSessionKey.value;
	const refreshingKey = sessionStore.refreshInProgressKey.value;
	const view = sessionStore.sessionListView.value;
	const query = archivedQuery.value;
	const expandedKeys = sessionStore.expandedSessionKeys.value;
	const [nowMs, setNowMs] = useState(Date.now);

	// Spinner animation via setInterval
	const spinnersRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let idx = 0;
		const timer = setInterval(() => {
			idx = (idx + 1) % spinnerFrames.length;
			if (!spinnersRef.current) return;
			const els = spinnersRef.current.querySelectorAll(
				".session-item.replying .session-spinner, .session-item.loading .session-spinner",
			);
			for (const el of els) el.textContent = spinnerFrames[idx];
		}, 80);
		return () => clearInterval(timer);
	}, []);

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
	let filtered = allSessions.filter((s) => !pendingDelete.has(s.key));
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

	const descendantCounts: Record<string, number> = {};
	function countDescendants(key: string, seen: Set<string>): number {
		if (descendantCounts[key] !== undefined) return descendantCounts[key];
		let count = 0;
		for (const child of childrenMap[key] || []) {
			if (seen.has(child.key)) continue;
			seen.add(child.key);
			count += 1 + countDescendants(child.key, seen);
		}
		descendantCounts[key] = count;
		return count;
	}

	function renderTree(session: Session, depth: number, inAgentSection = false): VNode {
		const children = childrenMap[session.key] || [];
		const descendantCount = countDescendants(session.key, new Set([session.key]));
		const expanded = expandedKeys.has(session.key) || activeAncestors.has(session.key) || contextKeys.has(session.key);
		return (
			<>
				<SessionItem
					key={session.key}
					session={session}
					activeKey={activeKey}
					depth={depth}
					keyMap={keyMap}
					nowMs={nowMs}
					refreshing={session.key === refreshingKey}
					descendantCount={descendantCount}
					expanded={expanded}
					context={contextKeys.has(session.key)}
					inAgentSection={inAgentSection}
				/>
				{expanded && children.map((child) => renderTree(child, depth + 1, inAgentSection))}
			</>
		);
	}

	if (view !== "sessions") {
		return (
			<div ref={spinnersRef}>
				<SessionViewHeader view={view} count={filtered.length} />
				{roots.length > 0 ? roots.map((s) => renderTree(s, 0)) : <SessionViewEmpty view={view} />}
			</div>
		);
	}
	const visible = allSessions.filter((s) => !pendingDelete.has(s.key));
	const everyday = visible.filter((s) => !(isCronSession(s) || s.archived));
	return (
		<div ref={spinnersRef}>
			<SessionAgentFilter />
			<SessionFilters sessions={everyday}>
				<SessionViewButtons sessions={visible} activeKey={activeKey} />
			</SessionFilters>
			<OrganizedRoots roots={roots} pinned={pinned} activeKey={activeKey} nowMs={nowMs} renderTree={renderTree} />
		</div>
	);
}
