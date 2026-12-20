// ── Per-session actions for menus ───────────────────────────
//
// The session row menu, the chat title menu and the header buttons all act
// on a session through these functions.

import { signal } from "@preact/signals";
import { confirmAction } from "../confirm";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { withReason } from "../refusal";
import { fetchSessions, removeSessionFromClientState, switchSession } from "../sessions";
import { shareLinkDialog, shareVisibilityDialog } from "../share-dialogs";
import { projectStore } from "../stores/project-store";
import { sessionStore } from "../stores/session-store";
import type { RpcResponse } from "../types";
import { showToast } from "../ui";
import { clearSessionHistoryCache } from "./session-history";
import { sessionDisplayName } from "./session-label";

/** Sessions whose deletion can still be undone. */
export const pendingDeleteKeys = signal<Set<string>>(new Set());

/** The server keeps a session whose worktree has changes that are in no commit, unless it is forced. */
export function refusedForWorktree(res: RpcResponse | null | undefined): boolean {
	return !res?.ok && (res?.error?.serverMessage || res?.error?.message || "").includes("uncommitted changes");
}

export async function confirmWorktreeLoss(name: string): Promise<boolean> {
	const answer = await confirmAction({
		title: t("sessions:header.deleteWorktreeConfirm", { name }),
		text: t("sessions:header.deleteWorktreeText"),
		confirmLabel: t("sessions:header.deleteTooltip"),
		tone: "danger",
	});
	return answer !== null;
}

export async function renameSession(key: string, label: string): Promise<boolean> {
	const trimmed = label.trim();
	if (!trimmed) return false;
	const res = await sendRpc("sessions.patch", { key, label: trimmed });
	if (!res?.ok) {
		showToast(withReason(t("sessions:menu.renameFailed"), res?.error), "error");
		return false;
	}
	const session = sessionStore.getByKey(key);
	if (session) {
		session.label = trimmed;
		session.dataVersion.value++;
	}
	fetchSessions();
	return true;
}

export async function moveSessionToProject(key: string, projectId: string): Promise<void> {
	const res = await sendRpc("sessions.patch", { key, projectId });
	if (!res?.ok) {
		showToast(withReason(t("sessions:menu.moveFailed"), res?.error), "error");
		return;
	}
	const session = sessionStore.getByKey(key);
	if (session) {
		session.projectId = projectId;
		session.dataVersion.value++;
	}
	const project = projectStore.getById(projectId);
	showToast(
		projectId
			? t("sessions:menu.movedTo", { project: project?.label || projectId })
			: t("sessions:menu.removedFromProject"),
		"success",
	);
	fetchSessions();
}

/** Nest `key` under `parentKey` in the sidebar tree; `null` moves it to the top level. */
export async function setSessionParent(key: string, parentKey: string | null): Promise<void> {
	const res = await sendRpc("sessions.patch", { key, parentSessionKey: parentKey });
	if (!res?.ok) {
		showToast(withReason(t("sessions:menu.nestFailed"), res?.error), "error");
		return;
	}
	const session = sessionStore.getByKey(key);
	if (session && session.parentSessionKey !== (parentKey || "")) {
		session.parentSessionKey = parentKey || "";
		session.forkPoint = null;
		session.dataVersion.value++;
	}
	fetchSessions();
}

export async function forkSession(key: string): Promise<void> {
	const res = await sendRpc<{ sessionKey?: string }>("sessions.fork", { key });
	const forkKey = res?.payload?.sessionKey;
	if (!(res?.ok && forkKey)) {
		showToast(withReason(t("sessions:menu.forkFailed"), res?.error), "error");
		return;
	}
	fetchSessions();
	switchSession(forkKey);
}

interface SharePayload {
	path?: string;
	accessKey?: string;
}

function shareUrl(payload: SharePayload): string {
	let url = `${window.location.origin}${payload.path}`;
	if (payload.accessKey) url += `?k=${encodeURIComponent(payload.accessKey)}`;
	return url;
}

export async function shareSession(key: string): Promise<void> {
	const visibility = await shareVisibilityDialog();
	if (!visibility) return;
	const res = await sendRpc<SharePayload>("sessions.share.create", { key, visibility });
	if (!(res?.ok && res.payload?.path)) {
		showToast(withReason(t("sessions:menu.shareFailed"), res?.error), "error");
		return;
	}
	const url = shareUrl(res.payload);
	// Sharing appends a boundary notice to the session's history.
	clearSessionHistoryCache(key);
	if (sessionStore.activeSessionKey.value === key) switchSession(key);
	fetchSessions();
	try {
		await navigator.clipboard.writeText(url);
		showToast(t("sessions:menu.shareCopied"), "success");
	} catch {
		await shareLinkDialog(url, visibility);
	}
	if (visibility === "private") showToast(t("sessions:share.privateNotice"), "success");
}

/** Gives the session to another agent; false when the server refused, which is then said. */
export async function setSessionAgent(key: string, agentId: string): Promise<boolean> {
	const res = await sendRpc("agents.set_session", { session_key: key, agent_id: agentId });
	if (!res?.ok) {
		showToast(withReason(t("sessions:header.agentSwitchFailed"), res?.error), "error");
		return false;
	}
	const session = sessionStore.getByKey(key);
	if (session) {
		session.agent_id = agentId;
		session.dataVersion.value++;
	}
	void fetchSessions();
	return true;
}

export async function setArchived(key: string, archived: boolean): Promise<void> {
	const res = await sendRpc("sessions.patch", { key, archived });
	if (!res?.ok) {
		showToast(
			withReason(t(archived ? "sessions:menu.archiveFailed" : "sessions:menu.unarchiveFailed"), res?.error),
			"error",
		);
		return;
	}
	const session = sessionStore.getByKey(key);
	if (session) {
		session.archived = archived;
		session.dataVersion.value++;
	}
	const isShown = sessionStore.activeSessionKey.value === key;
	if (archived && isShown && sessionStore.sessionListView.value !== "archived") switchSession("main");
	fetchSessions();
}

function setPendingDelete(key: string, pending: boolean): void {
	const next = new Set(pendingDeleteKeys.value);
	if (pending) next.add(key);
	else next.delete(key);
	pendingDeleteKeys.value = next;
}

function neighbourKey(key: string): string {
	const sessions = sessionStore.sessions.value.filter((s) => !pendingDeleteKeys.value.has(s.key));
	const index = sessions.findIndex((s) => s.key === key);
	const session = sessions[index];
	if (session?.parentSessionKey) return session.parentSessionKey;
	return sessions[index + 1]?.key || sessions[index - 1]?.key || "main";
}

async function deletePending(key: string, nextKey: string, name: string, force = false): Promise<void> {
	const res = await sendRpc("sessions.delete", force ? { key, force } : { key });
	setPendingDelete(key, false);
	if (res?.ok) removeSessionFromClientState(key, { nextKey });
	else if (refusedForWorktree(res)) {
		showToast(t("sessions:menu.keptForWorktree", { name }), "warning", {
			action: {
				label: t("sessions:header.deleteTooltip"),
				onClick: async () => {
					if (await confirmWorktreeLoss(name)) await deletePending(key, nextKey, name, true);
				},
			},
		});
	} else showToast(withReason(t("sessions:header.deleteFailed"), res?.error), "error");
	fetchSessions();
}

/**
 * Hide the session at once, and delete it on the server when the toast that
 * offers to undo is gone. Undo brings it back untouched.
 */
export function deleteSessionWithUndo(key: string): void {
	const wasActive = sessionStore.activeSessionKey.value === key;
	const next = neighbourKey(key);
	setPendingDelete(key, true);
	if (wasActive) switchSession(next);
	const label = sessionDisplayName(sessionStore.getByKey(key) ?? { key });
	showToast(t("sessions:menu.deleted", { name: label }), "info", {
		action: {
			label: t("sessions:menu.undo"),
			onClick: () => {
				setPendingDelete(key, false);
				if (wasActive) switchSession(key);
			},
			onUnused: () => void deletePending(key, next, label),
		},
	});
}

/** The session for which the user picks a parent. */
export const nestingSessionKey = signal<string | null>(null);

/** The session whose name is being edited in the session list. */
export const renamingSessionKey = signal<string | null>(null);

export function canRenameSession(key: string): boolean {
	return key !== "main" && !key.startsWith("cron:");
}
