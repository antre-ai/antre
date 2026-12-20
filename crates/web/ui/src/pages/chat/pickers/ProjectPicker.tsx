// ── Project of the session, in the chat header ───────────────

import type { VNode } from "preact";
import { Combobox } from "../../../components/ui/Combobox";
import { type MenuItem, type MenuSpec, openContextMenu } from "../../../components/ui/Menu";
import { t, useTranslation } from "../../../i18n";
import { projectLabel, selectProject, sessionProjectId } from "../../../project-combo";
import { projectStore } from "../../../stores/project-store";

interface ProjectPickerProps {
	/** Where there is no room for the name of the project. */
	iconOnly?: boolean;
}

export function ProjectPicker({ iconOnly }: ProjectPickerProps): VNode | null {
	const { t: chatT } = useTranslation("chat");
	const projects = projectStore.projects.value;
	if (projects.length === 0) return null;
	return (
		<Combobox
			id="projectComboBtn"
			chip="default"
			icon="folder"
			iconOnly={iconOnly}
			aria-label={chatT("ctx.sec.project")}
			value={sessionProjectId.value}
			emptyLabel={chatT("common:sessions.noProject")}
			options={projects.map((project) => ({ value: project.id, label: projectLabel(project) }))}
			onChange={selectProject}
		/>
	);
}

function projectMenu(onPicked?: () => void): MenuSpec {
	const current = sessionProjectId.value;
	const options = [
		{ id: "", label: t("common:sessions.noProject") },
		...projectStore.projects.value.map((project) => ({ id: project.id, label: projectLabel(project) })),
	];
	return {
		label: t("chat:ctx.sec.project"),
		items: options.map((option) => ({
			...option,
			checked: option.id === current,
			onSelect: () => {
				selectProject(option.id);
				if (option.id) onPicked?.();
			},
		})),
	};
}

/** The same choice in the menu of the session, where the header has no room. */
export function projectMenuItem(): MenuItem | null {
	if (projectStore.projects.value.length === 0) return null;
	const { label, items } = projectMenu();
	return {
		id: "project",
		label,
		description: items.find((item) => item.checked)?.label,
		icon: "folder",
		onSelect: () => openContextMenu(projectMenu(), document.activeElement as HTMLElement),
	};
}

/**
 * Opens the list of projects: the one of the header, or under the title of the session where the header hides it.
 * `onPicked` runs once a project is chosen, not when the list is closed.
 */
export function openProjectPicker(onPicked?: () => void): void {
	const picker = document.getElementById("projectComboBtn");
	if (!onPicked && picker?.getClientRects().length) {
		picker.focus();
		picker.click();
		return;
	}
	const title = document.querySelector<HTMLElement>("#sessionNameMount .chat-toolbar__title button");
	if (title) openContextMenu(projectMenu(onPicked), title, { returnFocus: title });
}
