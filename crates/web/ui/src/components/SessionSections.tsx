// ── Session list sections and filters ───────────────────────
//
// Pinned sessions, the user's groups and the ungrouped sessions, each a
// collapsible section that session rows can be dragged onto.

import type { ComponentChildren, RefObject, VNode } from "preact";
import { useRef, useState } from "preact/hooks";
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
import { Button } from "./ui/Button";
import { InlineEdit } from "./ui/InlineEdit";
import { MenuButton, type MenuSpec } from "./ui/Menu";
import { Segmented } from "./ui/Segmented";
import { Select } from "./ui/Select";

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
	newGroupButton: RefObject<HTMLButtonElement | null>;
	children?: ComponentChildren;
}

/** The status filter, a branch picker once sessions have branches, and New group. */
export function SessionFilters({ sessions, newGroupButton, children }: SessionFiltersProps): VNode {
	const { t } = useTranslation("sessions");
	const branches = [...new Set(sessions.map((s) => s.worktree_branch).filter((b): b is string => !!b))].sort();
	const branch = branchFilter.value;
	return (
		<div className="session-filters">
			<Segmented
				size="sm"
				label={t("filters.status")}
				value={statusFilter.value}
				onChange={(status) => {
					statusFilter.value = status;
				}}
				options={STATUSES.map((value) => ({ value, label: t(`filters.${value}`) }))}
			/>
			{children}
			{(branches.length > 0 || branch) && (
				<Select
					size="sm"
					className="session-branch-filter"
					aria-label={t("filters.branch")}
					value={branch}
					placeholder={branch}
					onChange={(picked) => {
						branchFilter.value = picked;
					}}
					options={[
						{ value: "", label: t("filters.allBranches") },
						...branches.map((name) => ({ value: name, label: name })),
					]}
				/>
			)}
			<Button
				ref={newGroupButton}
				variant="ghost"
				size="sm"
				icon="list-plus"
				className="ml-auto"
				onClick={() => {
					pendingGroupSession.value = null;
					editingGroupId.value = "new";
				}}
			>
				{t("groups.new")}
			</Button>
		</div>
	);
}

// ── Group name input ────────────────────────────────────────

interface GroupNameInputProps {
	group?: SessionGroup;
	/** Where the name is shown, or the list while there is none yet. */
	returnFocus: RefObject<HTMLElement | null>;
}

export function GroupNameInput({ group, returnFocus }: GroupNameInputProps): VNode {
	const { t } = useTranslation("sessions");
	const close = (): void => {
		editingGroupId.value = null;
		pendingGroupSession.value = null;
	};
	return (
		<InlineEdit
			value={group?.name ?? ""}
			label={t("groups.nameLabel")}
			placeholder={t("groups.namePlaceholder")}
			maxLength={80}
			returnFocus={returnFocus}
			onCancel={close}
			onCommit={(name) => {
				const sessionKey = pendingGroupSession.value;
				close();
				if (group) void renameGroup(group.id, name);
				else void createGroup(name, sessionKey ?? undefined);
			}}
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
				icon: "edit",
				onSelect: () => {
					editingGroupId.value = group.id;
				},
			},
			{
				id: "up",
				label: t("groups.moveUp"),
				icon: "chevron-up",
				disabled: index === 0,
				onSelect: () => void moveGroup(group.id, -1),
			},
			{
				id: "down",
				label: t("groups.moveDown"),
				icon: "chevron-down",
				disabled: index === total - 1,
				onSelect: () => void moveGroup(group.id, 1),
			},
			{
				id: "delete",
				label: t("groups.delete"),
				icon: "trash",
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
	const header = useRef<HTMLDivElement>(null);
	const sectionMenu = group ? () => groupMenu(group, index, groups.length, t) : menu;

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
			<div className="session-section-header" ref={header}>
				{renaming ? (
					<GroupNameInput group={group} returnFocus={header} />
				) : (
					<Button
						variant="ghost"
						size="sm"
						icon={collapsed ? "chevron-right" : "chevron-down"}
						className="session-section-toggle"
						aria-expanded={!collapsed}
						onClick={() => toggleSectionCollapsed(id, collapsedByDefault)}
					>
						<span className="truncate">{title}</span>
						<span className="session-section-count">{count}</span>
					</Button>
				)}
				{sectionMenu && !renaming ? (
					<span className="session-menu-btn">
						<MenuButton label={t("groups.actionsFor", { name: title })} getMenu={sectionMenu} />
					</span>
				) : null}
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
