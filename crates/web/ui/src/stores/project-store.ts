// ── Project store (signal-based) ─────────────────────────────
//
// Single source of truth for project data.

import { signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import type { ProjectInfo, RpcResponse } from "../types";

// ── Signals ──────────────────────────────────────────────────
export const projects = signal<ProjectInfo[]>([]);

// ── Methods ──────────────────────────────────────────────────

/** Replace the full project list (e.g. after fetch or bootstrap). */
export function setAll(arr: ProjectInfo[]): void {
	projects.value = arr || [];
}

/** Fetch projects from the server via RPC. */
export function fetch(): Promise<void> {
	return sendRpc("projects.list", {}).then((r) => {
		const res = r as RpcResponse<ProjectInfo[]>;
		if (!res?.ok) return;
		setAll(res.payload || []);
	});
}

/** Look up a project by id. */
export function getById(id: string): ProjectInfo | null {
	return projects.value.find((p) => p.id === id) || null;
}

export const projectStore = {
	projects,
	fetch,
	getById,
};
