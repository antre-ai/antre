// ── Project store (signal-based) ─────────────────────────────
//
// Single source of truth for project data.

import { signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import { reasonOf } from "../refusal";
import { connected } from "../signals";
import type { ProjectInfo, RpcResponse } from "../types";

// ── Signals ──────────────────────────────────────────────────
export const projects = signal<ProjectInfo[]>([]);
/** Why the last list was refused: the one that is shown may be old, or empty. */
export const listFailure = signal<string | null>(null);

// ── Methods ──────────────────────────────────────────────────

/** Replace the full project list (e.g. after fetch or bootstrap). */
export function setAll(arr: ProjectInfo[]): void {
	projects.value = arr || [];
}

/** Fetch projects from the server via RPC. */
export function fetch(): Promise<void> {
	return sendRpc("projects.list", {}).then((r) => {
		const res = r as RpcResponse<ProjectInfo[]>;
		// A call that ends with the connection is made again by the next one.
		if (res.ok || connected.value) listFailure.value = res.ok ? null : reasonOf(res.error);
		if (res.ok) setAll(res.payload || []);
	});
}

/** Look up a project by id. */
export function getById(id: string): ProjectInfo | null {
	return projects.value.find((p) => p.id === id) || null;
}

export const projectStore = {
	projects,
	listFailure,
	fetch,
	getById,
};
