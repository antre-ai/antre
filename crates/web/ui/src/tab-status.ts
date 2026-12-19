// ── Browser tab: title, unread count and favicon status ─────

import { computed, effect, signal } from "@preact/signals";
import { type FaviconStatus, formatPageTitle, setFaviconStatus } from "./branding";
import * as gon from "./gon";
import { agentDisplayName } from "./helpers";
import { locale } from "./i18n";
import { chatPageOpen } from "./router";
import { rowSlot } from "./sessions/row-status";
import { sessionDisplayName } from "./sessions/session-label";
import { sessionHasPendingApproval } from "./stores/approval-store";
import { sessionHasPendingQuestion } from "./stores/question-store";
import { rowOf } from "./stores/session-row-store";
import { sessionStore } from "./stores/session-store";

/** Replies that arrived, in any session, since the tab was hidden. */
const hiddenReplies = signal(0);
const branch = signal<string | null>(null);
/** Agent names live in the gon data, which is not reactive. */
const namesVersion = signal(0);

const openSession = computed(() => (chatPageOpen.value ? sessionStore.activeSession.value : null));

/** The gateway's row count skips the session this tab has open, so replies are counted here. */
export function countHiddenReply(): void {
	if (document.hidden) hiddenReplies.value++;
}

function currentTitle(): string {
	void namesVersion.value;
	void locale.value;
	const session = openSession.value;
	void session?.dataVersion.value;
	return formatPageTitle({
		session: session && { title: sessionDisplayName(session), agent: agentDisplayName(session.agent_id) },
		branch: branch.value,
		unread: hiddenReplies.value,
	});
}

const faviconStatus = computed<FaviconStatus | null>(() => {
	const session = openSession.value;
	if (!session) return null;
	const replying = session.replying.value;
	const activity = rowOf(session.key).activity;
	const slot = rowSlot({
		awaitingApproval: sessionHasPendingApproval(session.key) || sessionHasPendingQuestion(session.key),
		quotaWait: !replying && session.quotaWait.value !== null,
		running: replying || activity.running,
		error: activity.error,
		unread: false,
	});
	if (slot === "approval") return "approval";
	return slot === "running" ? "replying" : null;
});

let installed = false;

export function installTabStatus(): void {
	if (installed) return;
	installed = true;
	const namesChanged = (): void => {
		namesVersion.value++;
	};
	gon.onChange("agents", namesChanged);
	gon.onChange("identity", namesChanged);
	branch.value = gon.get("git_branch") || null;
	gon.onChange("git_branch", (value) => {
		branch.value = value || null;
	});
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) hiddenReplies.value = 0;
	});
	effect(() => {
		document.title = currentTitle();
	});
	effect(() => {
		void setFaviconStatus(faviconStatus.value);
	});
}
