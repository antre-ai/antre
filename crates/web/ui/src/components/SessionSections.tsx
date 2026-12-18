// ── Session list sections and filters ───────────────────────
//
// Pinned sessions, the user's groups and the ungrouped sessions, each a
// collapsible section that session rows can be dragged onto.

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useTranslation } from "../i18n";
import {
	branchFilter,
	createGroup,
	deleteGroup,
	editingGroupId,
	isSectionCollapsed,
	moveGroup,
	moveSessionToGroup,
	PINNED,
	pendingGroupSession,
	renameGroup,
	SESSION_DRAG_TYPE,
	type SessionGroup,
	type StatusFilter,
	sessionGroups,
	setPinned,
	statusFilter,
	toggleSectionCollapsed,
	UNGROUPED,
} from "../sessions/organization";
import type { Session } from "../stores/session-store";
import type { MenuSpec } from "./ui/Menu";
import { MenuButton } from "./ui/Menu";

// ── Filters ─────────────────────────────────────────────────

const STATUSES: StatusFilter[] = ["all", "running", "unread"];

export function isUnread(session: Session, activeKey: string): boolean {
	return (
		session.localUnread.value ||
		(session.key !== activeKey && session.badgeCount.value > (session.lastSeenMessageCount || 0))
	);
}

export function matchesFilters(session: Session, activeKey: string): boolean {
	const branch = branchFilter.value;
	if (branch && session.worktree_branch !== branch) return false;
	switch (statusFilter.value) {
		case "running":
			return session.replying.value;
		case "unread":
			return isUnread(session, activeKey);
		default:
			return true;
	}
}

interface SessionFiltersProps {
	sessions: Session[];
	children?: ComponentChildren;
}

/** Status chips, a branch picker once sessions have branches, and New group. */
export function SessionFilters({ sessions, children }: SessionFiltersProps): VNode {
	const { t } = useTranslation("sessions");
	const branches = [...new Set(sessions.map((s) => s.worktree_branch).filter((b): b is string => !!b))].sort();
	const status = statusFilter.value;
	return (
		<div className="session-filters">
			<fieldset className="session-agent-filter" aria-label={t("filters.status")}>
				{STATUSES.map((value) => (
					<button
						key={value}
						type="button"
						className="session-agent-filter-chip"
						aria-pressed={status === value}
						onClick={() => {
							statusFilter.value = value;
						}}
					>
						{t(`filters.${value}`)}
					</button>
				))}
			</fieldset>
			{children}
			{(branches.length > 0 || branchFilter.value) && (
				<select
					className="session-branch-filter"
					aria-label={t("filters.branch")}
					value={branchFilter.value}
					onChange={(e) => {
						branchFilter.value = (e.target as HTMLSelectElement).value;
					}}
				>
					<option value="">{t("filters.allBranches")}</option>
					{branches.map((branch) => (
						<option key={branch} value={branch}>
							{branch}
						</option>
					))}
				</select>
			)}
			<button
				type="button"
				className="session-new-group"
				onClick={() => {
					pendingGroupSession.value = null;
					editingGroupId.value = "new";
				}}
			>
				<span className="icon icon-xs icon-list-plus" aria-hidden="true" />
				{t("groups.new")}
			</button>
		</div>
	);
}

// ── Group name input ────────────────────────────────────────

interface GroupNameInputProps {
	group?: SessionGroup;
}

export function GroupNameInput({ group }: GroupNameInputProps): VNode {
	const { t } = useTranslation("sessions");
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		ref.current?.focus();
		ref.current?.select();
	}, []);
	const finish = (commit: boolean): void => {
		if (editingGroupId.value === null) return;
		const name = (ref.current?.value || "").trim();
		const sessionKey = pendingGroupSession.value;
		editingGroupId.value = null;
		pendingGroupSession.value = null;
		if (!(commit && name)) return;
		if (group) {
			if (name !== group.name) void renameGroup(group.id, name);
		} else {
			void createGroup(name, sessionKey ?? undefined);
		}
	};
	return (
		<input
			ref={ref}
			className="session-group-input"
			aria-label={t("groups.nameLabel")}
			placeholder={t("groups.namePlaceholder")}
			defaultValue={group?.name || ""}
			maxLength={80}
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key === "Enter") finish(true);
				else if (e.key === "Escape") finish(false);
			}}
			onBlur={() => finish(true)}
		/>
	);
}

// ── Section ─────────────────────────────────────────────────

interface SectionProps {
	id: string;
	title: string;
	count: number;
	/** Called with the key of a session row dropped on the section; without it the section takes no drops. */
	onDropSession?: (key: string) => void;
	/** Closed until opened in this browser. */
	collapsedByDefault?: boolean;
	/** Open whatever its collapsed state, e.g. while it holds the active session. */
	forceOpen?: boolean;
	group?: SessionGroup;
	/** Menu of a section that is not a group. */
	menu?: () => MenuSpec;
	/** A project inside an agent section is indented one step. */
	level?: "project";
	children: ComponentChildren;
}

function groupMenu(group: SessionGroup, index: number, total: number, t: (key: string) => string): MenuSpec {
	return {
		label: group.name,
		items: [
			{
				id: "rename",
				label: t("groups.rename"),
				icon: "icon-code",
				onSelect: () => {
					editingGroupId.value = group.id;
				},
			},
			{
				id: "up",
				label: t("groups.moveUp"),
				disabled: index === 0,
				onSelect: () => void moveGroup(group.id, -1),
			},
			{
				id: "down",
				label: t("groups.moveDown"),
				disabled: index === total - 1,
				onSelect: () => void moveGroup(group.id, 1),
			},
			{
				id: "delete",
				label: t("groups.delete"),
				icon: "icon-x-circle",
				danger: true,
				separatorBefore: true,
				onSelect: () => void deleteGroup(group.id),
			},
		],
	};
}

export function SessionSection({
	id,
	title,
	count,
	onDropSession,
	collapsedByDefault = false,
	forceOpen = false,
	group,
	menu,
	level,
	children,
}: SectionProps): VNode {
	const { t } = useTranslation("sessions");
	const [dropping, setDropping] = useState(false);
	const collapsed = !forceOpen && isSectionCollapsed(id, collapsedByDefault);
	const groups = sessionGroups.value;
	const index = group ? groups.findIndex((g) => g.id === group.id) : -1;
	const renaming = !!group && editingGroupId.value === group.id;

	const accepts = (e: DragEvent): boolean => !!onDropSession && !!e.dataTransfer?.types.includes(SESSION_DRAG_TYPE);
	return (
		<section
			className={`session-section${level ? ` session-section-${level}` : ""}${dropping ? " drop-target" : ""}`}
			data-section={id}
			aria-label={title}
			onDragOver={(e) => {
				if (!accepts(e)) return;
				e.preventDefault();
				setDropping(true);
			}}
			onDragLeave={(e) => {
				if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDropping(false);
			}}
			onDrop={(e) => {
				setDropping(false);
				const key = e.dataTransfer?.getData(SESSION_DRAG_TYPE);
				if (!(key && onDropSession)) return;
				e.preventDefault();
				onDropSession(key);
			}}
		>
			<div className="session-section-header">
				{renaming ? (
					<GroupNameInput group={group} />
				) : (
					<button
						type="button"
						className="session-section-toggle"
						aria-expanded={!collapsed}
						onClick={() => toggleSectionCollapsed(id, collapsedByDefault)}
					>
						<span className="session-section-chevron" aria-hidden="true">
							{"›"}
						</span>
						<span className="session-section-title">{title}</span>
						<span className="session-section-count">{count}</span>
					</button>
				)}
				{group && !renaming && (
					<MenuButton
						bare
						className="session-menu-btn"
						label={t("groups.actionsFor", { name: group.name })}
						getMenu={() => groupMenu(group, index, groups.length, t)}
					/>
				)}
				{!group && menu && (
					<MenuButton
						bare
						className="session-menu-btn"
						label={t("groups.actionsFor", { name: title })}
						getMenu={menu}
					/>
				)}
			</div>
			{!collapsed && children}
		</section>
	);
}

/** Where a dropped session goes, per section kind. */
export function dropHandler(sectionId: string, pinnedKeys: Set<string>): (key: string) => void {
	if (sectionId === PINNED) return (key) => void setPinned(key, true);
	const groupId = sectionId === UNGROUPED ? null : sectionId;
	return (key) => {
		if (pinnedKeys.has(key)) void setPinned(key, false);
		void moveSessionToGroup(key, groupId);
	};
}
