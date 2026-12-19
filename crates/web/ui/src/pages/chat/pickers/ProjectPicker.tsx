// ── Project of the session, in the chat header ───────────────

import type { VNode } from "preact";
import { Combobox } from "../../../components/ui/Combobox";
import { type MenuItem, openContextMenu } from "../../../components/ui/Menu";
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

/** The same choice in the menu of the session, where the header has no room. */
export function projectMenuItem(): MenuItem | null {
	const projects = projectStore.projects.value;
	if (projects.length === 0) return null;
	const options = [
		{ id: "", label: t("common:sessions.noProject") },
		...projects.map((project) => ({ id: project.id, label: projectLabel(project) })),
	];
	const current = sessionProjectId.value;
	const label = t("chat:ctx.sec.project");
	return {
		id: "project",
		label,
		description: options.find((option) => option.id === current)?.label,
		icon: "folder",
		onSelect: () => {
			const items = options.map((option) => ({
				...option,
				checked: option.id === current,
				onSelect: () => selectProject(option.id),
			}));
			openContextMenu({ label, items }, document.activeElement as HTMLElement);
		},
	};
}
