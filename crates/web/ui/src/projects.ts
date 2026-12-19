// ── Project list ─────────────────────────────────────────────

import { renderSessionProjectSelect } from "./project-combo";
import * as S from "./state";
import { projectStore } from "./stores/project-store";

export function fetchProjects(): void {
	projectStore.fetch().then(() => {
		const projects = projectStore.projects.value;
		// Dual-write to state.js for backward compat
		S.setProjects(projects);
		renderSessionProjectSelect();
		// Show or hide the chat-header project combo depending on whether
		// projects exist.  Matches the pattern used by fetchNodes() for
		// the node selector.
		if (S.projectCombo) {
			S.projectCombo.classList.toggle("hidden", projects.length === 0);
		}
	});
}
