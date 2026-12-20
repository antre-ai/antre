// ── Session context menu ────────────────────────────────────

import { type MenuItem, type MenuSpec, openContextMenu } from "../components/ui/Menu";
import { formatDateTime } from "../format";
import { t } from "../i18n";
import { openSessionInPane } from "../pages/chat/panes/session/session-panes";
import { isArchivableSession } from "../sessions";
import { projectStore } from "../stores/project-store";
import { activeSessionKey, type Session } from "../stores/session-store";
import {
	editingGroupId,
	groupOf,
	moveSessionToGroup,
	pendingGroupSession,
	pinnedSessionKeys,
	sessionGroups,
	togglePinned,
} from "./organization";
import {
	canRenameSession,
	deleteSessionWithUndo,
	forkSession,
	moveSessionToProject,
	nestingSessionKey,
	renamingSessionKey,
	setArchived,
	setSessionParent,
	shareSession,
} from "./session-actions";
import { sessionDisplayName } from "./session-label";

function projectMenu(session: Session, anchor: { x: number; y: number }): void {
	const items: MenuItem[] = projectStore.projects.value.map((project) => ({
		id: `project-${project.id}`,
		label: String(project.label || project.id),
		icon: "folder",
		checked: project.id === session.projectId,
		onSelect: () => void moveSessionToProject(session.key, project.id),
	}));
	items.push({
		id: "project-none",
		label: t("sessions:menu.noProject"),
		checked: !session.projectId,
		onSelect: () => void moveSessionToProject(session.key, ""),
	});
	openContextMenu({ label: t("sessions:menu.moveToProjectTitle"), items }, anchor);
}

function groupMenu(session: Session, anchor: { x: number; y: number }): void {
	const current = groupOf(session.key);
	const items: MenuItem[] = sessionGroups.value.map((group) => ({
		id: `group-${group.id}`,
		label: group.name,
		checked: group.id === current,
		onSelect: () => void moveSessionToGroup(session.key, group.id),
	}));
	items.push(
		{
			id: "group-none",
			label: t("sessions:groups.ungrouped"),
			checked: !current,
			onSelect: () => void moveSessionToGroup(session.key, null),
		},
		{
			id: "group-new",
			label: t("sessions:groups.new"),
			icon: "plus",
			separatorBefore: true,
			onSelect: () => {
				pendingGroupSession.value = session.key;
				editingGroupId.value = "new";
			},
		},
	);
	openContextMenu({ label: t("sessions:groups.moveTitle"), items }, anchor);
}

interface MenuPoint {
	x: number;
	y: number;
}

function rowAnchor(key: string): MenuPoint {
	const row = document.querySelector<HTMLElement>(`.session-item[data-session-key="${CSS.escape(key)}"]`);
	const rect = row?.getBoundingClientRect();
	return { x: rect ? rect.right : 80, y: rect ? rect.top : 80 };
}

interface SessionMenuPlace {
	/** Where the lists of projects and groups open. */
	anchor?: () => MenuPoint;
	/** Edits the name where the menu is. */
	onRename?: () => void;
	/** Entries that only make sense there, before Archive. */
	extras?: MenuItem[];
}

/** The same menu for a row of the list and for the title of the open session. */
export function sessionMenu(session: Session, place: SessionMenuPlace = {}): MenuSpec {
	const { anchor = () => rowAnchor(session.key), extras = [] } = place;
	const canArchive = isArchivableSession(session.toMeta());
	const pinned = pinnedSessionKeys.value.has(session.key);
	const isCron = session.key.startsWith("cron:");
	const isMain = session.key === "main";
	const onScreen = session.key === activeSessionKey.value || document.body.classList.contains("is-embedded");
	const items: Array<MenuItem | false> = [
		!isCron && {
			id: "rename",
			label: t("sessions:menu.rename"),
			icon: "edit",
			disabled: !canRenameSession(session.key),
			description: isMain ? t("sessions:menu.mainKeepsName") : undefined,
			onSelect:
				place.onRename ??
				(() => {
					renamingSessionKey.value = session.key;
				}),
		},
		{
			id: "pin",
			label: pinned ? t("sessions:menu.unpin") : t("sessions:menu.pin"),
			icon: "pin",
			onSelect: () => togglePinned(session.key),
		},
		!isCron && {
			id: "move",
			label: t("sessions:menu.moveToProject"),
			icon: "folder",
			onSelect: () => projectMenu(session, anchor()),
		},
		!onScreen && {
			id: "open-in-pane",
			label: t("sessions:menu.openInPane"),
			icon: "pane",
			onSelect: () => openSessionInPane(session.key, sessionDisplayName(session)),
		},
		!isCron && {
			id: "group",
			label: t("sessions:groups.moveTo"),
			icon: "list-plus",
			onSelect: () => groupMenu(session, anchor()),
		},
		!isCron && {
			id: "nest",
			label: t("sessions:menu.nestUnder"),
			icon: "indent",
			onSelect: () => {
				nestingSessionKey.value = session.key;
			},
		},
		!!session.parentSessionKey &&
			!isCron && {
				id: "unnest",
				label: t("sessions:menu.moveToTopLevel"),
				icon: "outdent",
				onSelect: () => void setSessionParent(session.key, null),
			},
		!isCron && {
			id: "fork",
			label: t("sessions:header.fork"),
			icon: "fork",
			separatorBefore: true,
			onSelect: () => void forkSession(session.key),
		},
		!isCron && {
			id: "share",
			label: t("sessions:menu.share"),
			icon: "share",
			onSelect: () => void shareSession(session.key),
		},
		...extras.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item)),
		canArchive && {
			id: "archive",
			label: session.archived ? t("sessions:header.unarchive") : t("sessions:header.archive"),
			icon: "archive",
			separatorBefore: isCron || extras.length > 0,
			onSelect: () => void setArchived(session.key, !session.archived),
		},
		{
			id: "delete",
			label: t("sessions:header.delete"),
			icon: "trash",
			danger: true,
			separatorBefore: true,
			onSelect: () => deleteSessionWithUndo(session.key),
		},
	];
	return {
		label: sessionDisplayName(session),
		items: items.filter((item) => item !== false),
		note: session.updatedAt ? t("sessions:menu.lastActivity", { when: formatDateTime(session.updatedAt) }) : undefined,
	};
}
