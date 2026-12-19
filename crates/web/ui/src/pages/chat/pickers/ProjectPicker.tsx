// ── Project of the session, in the chat header ───────────────

import type { VNode } from "preact";
import { Combobox } from "../../../components/ui/Combobox";
import { useTranslation } from "../../../i18n";
import { projectLabel, selectProject, sessionProjectId } from "../../../project-combo";
import { projectStore } from "../../../stores/project-store";

interface ProjectPickerProps {
	/** Where there is no room for the name of the project. */
	iconOnly?: boolean;
}

export function ProjectPicker({ iconOnly }: ProjectPickerProps): VNode | null {
	const { t } = useTranslation("chat");
	const projects = projectStore.projects.value;
	if (projects.length === 0) return null;
	return (
		<Combobox
			id="projectComboBtn"
			chip="default"
			icon="folder"
			iconOnly={iconOnly}
			aria-label={t("ctx.sec.project")}
			value={sessionProjectId.value}
			emptyLabel={t("common:sessions.noProject")}
			options={projects.map((project) => ({ value: project.id, label: projectLabel(project) }))}
			onChange={selectProject}
		/>
	);
}
