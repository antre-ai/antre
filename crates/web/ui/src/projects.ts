// ── Project list ─────────────────────────────────────────────

import * as S from "./state";
import { projectStore } from "./stores/project-store";

export function fetchProjects(): Promise<void> {
	return projectStore.fetch().then(() => {
		const projects = projectStore.projects.value;
		// Dual-write to state.js for backward compat
		S.setProjects(projects);
	});
}
