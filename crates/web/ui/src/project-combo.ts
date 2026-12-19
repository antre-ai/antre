// ── Project of the session on screen ─────────────────────────

import { signal } from "@preact/signals";
import { sendRpc } from "./helpers";
import * as S from "./state";
import type { ProjectInfo } from "./types";

/** Empty without a project. */
export const sessionProjectId = signal(S.activeProjectId);

export function projectLabel(project: ProjectInfo): string {
	return typeof project.label === "string" && project.label ? project.label : project.id;
}

export function selectProject(id: string): void {
	S.setActiveProjectId(id);
	localStorage.setItem("antre-project", S.activeProjectId);
	sessionProjectId.value = id;
	if (S.connected && S.activeSessionKey) {
		sendRpc("sessions.patch", { key: S.activeSessionKey, projectId: id });
	}
}

/** Shows the project of the session that comes on screen. */
export function updateSessionProjectSelect(projectId: string): void {
	sessionProjectId.value = projectId;
}
