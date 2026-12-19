// ── Session context menu ────────────────────────────────────

import { type MenuItem, type MenuSpec, openContextMenu } from "../components/ui/Menu";
import { t } from "../i18n";
import { openSessionInPane } from "../pages/chat/panes/session/session-panes";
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

function rowAnchor(key: string): { x: number; y: number } {
	const row = document.querySelector<HTMLElement>(`.session-item[data-session-key="${CSS.escape(key)}"]`);
	const rect = row?.getBoundingClientRect();
	return { x: rect ? rect.right : 80, y: rect ? rect.top : 80 };
}

export function sessionMenu(session: Session): MenuSpec {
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
			onSelect: () => {
				renamingSessionKey.value = session.key;
			},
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
			onSelect: () => projectMenu(session, rowAnchor(session.key)),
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
			onSelect: () => groupMenu(session, rowAnchor(session.key)),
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
		{
			id: "archive",
			label: session.archived ? t("sessions:header.unarchive") : t("sessions:header.archive"),
			icon: "archive",
			separatorBefore: isCron,
			// Archiving main stays in the chat header; an archived main must be
			// restorable from the archived list, where only this menu exists.
			disabled: isMain && !session.archived,
			description: isMain && !session.archived ? t("sessions:menu.mainFromTitle") : undefined,
			onSelect: () => void setArchived(session.key, !session.archived),
		},
		{
			id: "delete",
			label: t("sessions:header.delete"),
			icon: "trash",
			danger: true,
			separatorBefore: true,
			disabled: isMain,
			description: isMain ? t("sessions:menu.mainFromTitle") : undefined,
			onSelect: () => deleteSessionWithUndo(session.key),
		},
	];
	return { label: sessionDisplayName(session), items: items.filter((item) => item !== false) };
}
