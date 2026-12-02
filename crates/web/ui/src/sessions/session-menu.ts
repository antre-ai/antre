// ── Session context menu ────────────────────────────────────

import { type MenuItem, type MenuSpec, openContextMenu } from "../components/ContextMenu";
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
	renamingSessionKey,
	setArchived,
	shareSession,
} from "./session-actions";
import { sessionDisplayName } from "./session-label";

function projectMenu(session: Session, anchor: { x: number; y: number }): void {
	const items: MenuItem[] = projectStore.projects.value.map((project) => ({
		id: `project-${project.id}`,
		label: String(project.label || project.id),
		icon: project.id === session.projectId ? "icon-checkmark" : "icon-folder",
		onSelect: () => void moveSessionToProject(session.key, project.id),
	}));
	items.push({
		id: "project-none",
		label: t("sessions:menu.noProject"),
		separatorBefore: items.length > 0,
		disabled: !session.projectId,
		onSelect: () => void moveSessionToProject(session.key, ""),
	});
	openContextMenu({ label: t("sessions:menu.moveToProjectTitle"), items }, anchor);
}

function groupMenu(session: Session, anchor: { x: number; y: number }): void {
	const current = groupOf(session.key);
	const items: MenuItem[] = sessionGroups.value.map((group) => ({
		id: `group-${group.id}`,
		label: group.name,
		icon: group.id === current ? "icon-checkmark" : "icon-layers",
		onSelect: () => void moveSessionToGroup(session.key, group.id),
	}));
	items.push(
		{
			id: "group-none",
			label: t("sessions:groups.ungrouped"),
			separatorBefore: items.length > 0,
			disabled: !current,
			onSelect: () => void moveSessionToGroup(session.key, null),
		},
		{
			id: "group-new",
			label: t("sessions:groups.new"),
			icon: "icon-list-plus",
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
	return {
		label: sessionDisplayName(session),
		items: [
			{
				id: "rename",
				label: t("sessions:menu.rename"),
				icon: "icon-code",
				disabled: !canRenameSession(session.key),
				onSelect: () => {
					renamingSessionKey.value = session.key;
				},
			},
			{
				id: "pin",
				label: pinned ? t("sessions:menu.unpin") : t("sessions:menu.pin"),
				icon: "icon-list-plus",
				onSelect: () => togglePinned(session.key),
			},
			{
				id: "move",
				label: t("sessions:menu.moveToProject"),
				icon: "icon-folder",
				disabled: isCron,
				onSelect: () => {
					const row = document.querySelector<HTMLElement>(
						`.session-item[data-session-key="${CSS.escape(session.key)}"]`,
					);
					const rect = row?.getBoundingClientRect();
					projectMenu(session, { x: rect ? rect.right : 80, y: rect ? rect.top : 80 });
				},
			},
			{
				id: "open-in-pane",
				label: t("sessions:menu.openInPane"),
				icon: "icon-chat",
				disabled: session.key === activeSessionKey.value || document.body.classList.contains("is-embedded"),
				onSelect: () => openSessionInPane(session.key, sessionDisplayName(session)),
			},
			{
				id: "group",
				label: t("sessions:groups.moveTo"),
				icon: "icon-layers",
				disabled: isCron,
				onSelect: () => groupMenu(session, rowAnchor(session.key)),
			},
			{
				id: "fork",
				label: t("sessions:header.fork"),
				icon: "icon-git-fork",
				disabled: isCron,
				separatorBefore: true,
				onSelect: () => void forkSession(session.key),
			},
			{
				id: "share",
				label: t("sessions:menu.share"),
				icon: "icon-share",
				disabled: isCron,
				onSelect: () => void shareSession(session.key),
			},
			{
				id: "archive",
				label: session.archived ? t("sessions:header.unarchive") : t("sessions:header.archive"),
				icon: "icon-layers",
				// Archiving main stays in the chat header; an archived main must be
				// restorable from the archived list, where only this menu exists.
				disabled: session.key === "main" && !session.archived,
				onSelect: () => void setArchived(session.key, !session.archived),
			},
			{
				id: "delete",
				label: t("sessions:header.delete"),
				icon: "icon-x-circle",
				danger: true,
				separatorBefore: true,
				disabled: session.key === "main",
				onSelect: () => deleteSessionWithUndo(session.key),
			},
		],
	};
}
