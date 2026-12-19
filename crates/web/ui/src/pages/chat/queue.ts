// ── Queued messages ─────────────────────────────────────────
//
// A message sent while a reply runs is queued by the server and, by
// default, replayed when the run ends. The user can instead steer the
// running reply with it (`chat.inject_queued`: the model reads it between
// two steps, the reply keeps going) or stop the reply and send it now
// (`chat.steer`). Until it is sent it can be edited or dropped.
//
// The client keeps its own copy (keyed by the `_seq` it sent) to show the
// tray, and moves an entry into the transcript once the server sends it.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { bumpSessionCount, cacheOutgoingUserMessage } from "../../sessions";
import * as S from "../../state";
import { removeSentMessage } from "../../stores/session-history-cache";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { addUserMessage, closeStream } from "./transcript/actions";

/** Why the server holds a message: the reply that runs, a provider quota, or a stuck session it is freeing. */
export type QueueWaitReason = "active_run" | "quota_wait" | "recovering";

export interface QueuedEntry {
	seq: number;
	sessionKey: string;
	text: string;
	/** The parts of a message with attachments, as sent. */
	content?: unknown[];
	/** Handed to the running reply, waiting for it to read it. */
	steering?: boolean;
	reason?: QueueWaitReason;
}

export function isQueueWaitReason(value: unknown): value is QueueWaitReason {
	return value === "active_run" || value === "quota_wait" || value === "recovering";
}

/** What to do with a message typed while a reply runs. */
export type QueueMode = "wait" | "steer" | "now";

export const queuedMessages = signal<QueuedEntry[]>([]);

export function queuedForSession(sessionKey: string): QueuedEntry[] {
	return queuedMessages.value.filter((entry) => entry.sessionKey === sessionKey);
}

/** The oldest entry the user can still act on. */
export function nextActionableQueued(sessionKey: string): QueuedEntry | undefined {
	return queuedForSession(sessionKey).find((entry) => !entry.steering);
}

function findEntry(sessionKey: string, seq: number): QueuedEntry | undefined {
	return queuedMessages.value.find((e) => e.sessionKey === sessionKey && e.seq === seq);
}

export function enqueueMessage(entry: QueuedEntry): void {
	queuedMessages.value = [
		...queuedMessages.value.filter((e) => !(e.sessionKey === entry.sessionKey && e.seq === entry.seq)),
		entry,
	];
}

/** The server queued a message shown as sent: it is not in the conversation yet. */
export function holdSentMessage(entry: QueuedEntry): void {
	removeSentMessage(entry.sessionKey, entry.seq);
	bumpSessionCount(entry.sessionKey, -1);
	enqueueMessage(entry);
}

/** The server put a queued message in the conversation. */
function recordSent(sessionKey: string, seq: number, text: string, content?: unknown[]): void {
	bumpSessionCount(sessionKey, 1);
	cacheOutgoingUserMessage(sessionKey, { text, content, _seq: seq });
}

function removeEntry(sessionKey: string, seq: number): QueuedEntry | undefined {
	const entry = findEntry(sessionKey, seq);
	if (entry) queuedMessages.value = queuedMessages.value.filter((e) => e !== entry);
	return entry;
}

function setSteering(sessionKey: string, seq: number, steering: boolean): void {
	queuedMessages.value = queuedMessages.value.map((e) =>
		e.sessionKey === sessionKey && e.seq === seq ? { ...e, steering } : e,
	);
}

/** The server said why this session's messages wait. */
export function setQueueWaitReason(sessionKey: string, reason: QueueWaitReason): void {
	if (!queuedMessages.value.some((e) => e.sessionKey === sessionKey && e.reason !== reason)) return;
	queuedMessages.value = queuedMessages.value.map((e) => (e.sessionKey === sessionKey ? { ...e, reason } : e));
}

interface ServerQueuedMessage {
	seq: number | null;
	text: string;
	steering: boolean;
}

interface ServerQueue {
	messages: ServerQueuedMessage[];
	reason?: string;
}

/**
 * After a reload the tray is empty while the server still holds the
 * session's queue: show it again, and return the highest `seq` it uses so
 * new messages are numbered past it (a reused `seq` would make Remove or
 * Stop and send act on another message).
 */
export async function restoreQueuedFromServer(sessionKey: string): Promise<number> {
	const res = await sendRpc<ServerQueue>("chat.queued", { sessionKey });
	if (!(res?.ok && res.payload)) return 0;
	const reason = isQueueWaitReason(res.payload.reason) ? res.payload.reason : undefined;
	const restored: QueuedEntry[] = res.payload.messages
		.filter((message): message is ServerQueuedMessage & { seq: number } => typeof message.seq === "number")
		.map((message) => ({ seq: message.seq, sessionKey, text: message.text, steering: message.steering, reason }));
	const others = queuedMessages.value.filter((e) => e.sessionKey !== sessionKey);
	queuedMessages.value = [...others, ...restored];
	return restored.reduce((max, entry) => Math.max(max, entry.seq), 0);
}

export function clearQueuedMessages(sessionKey: string): void {
	queuedMessages.value = queuedMessages.value.filter((entry) => entry.sessionKey !== sessionKey || entry.steering);
}

/** Another client (or this one) removed a queued message on the server. */
export function handleQueueItemRemoved(sessionKey: string, seq: number): void {
	removeEntry(sessionKey, seq);
}

/** The server replays the oldest queued message: show it as sent. */
export function moveFirstQueuedToTranscript(sessionKey: string): void {
	const first = nextActionableQueued(sessionKey);
	if (!first) return;
	removeEntry(sessionKey, first.seq);
	recordSent(sessionKey, first.seq, first.text, first.content);
	addUserMessage({ text: first.text, seq: first.seq });
}

/**
 * The server replayed the queued message `seq` without a reply ending first
 * (a stuck session it freed): move it from the tray to the transcript.
 * Returns whether it was queued here.
 */
export function showReplayedQueued(sessionKey: string, seq: number): boolean {
	const entry = removeEntry(sessionKey, seq);
	if (!entry) return false;
	recordSent(sessionKey, seq, entry.text, entry.content);
	if (sessionKey === sessionStore.activeSessionKey.value) addUserMessage({ text: entry.text, seq });
	return true;
}

/** A message was handed to the running reply (from any client). */
export function handleSteerPending(sessionKey: string, seq: number): void {
	setSteering(sessionKey, seq, true);
}

/** The running reply read these messages: show them in the transcript. */
export function handleSteerApplied(sessionKey: string, messages: { seq: number; text: string }[]): void {
	const active = sessionKey === sessionStore.activeSessionKey.value;
	for (const message of messages) {
		const entry = removeEntry(sessionKey, message.seq);
		recordSent(sessionKey, message.seq, entry?.text ?? message.text, entry?.content);
		if (!active) continue;
		closeStream();
		addUserMessage({
			text: entry?.text ?? message.text,
			seq: message.seq,
			footnote: t("chat:queue.steeredNote"),
		});
	}
}

/** The reply ended before reading them: they wait at the front of the queue again. */
export function handleSteerReturned(sessionKey: string, seqs: number[]): void {
	const returned = seqs
		.map((seq) => findEntry(sessionKey, seq))
		.filter((entry): entry is QueuedEntry => !!entry)
		.map((entry) => ({ ...entry, steering: false }));
	const rest = queuedMessages.value.filter(
		(e) => !returned.some((r) => r.sessionKey === e.sessionKey && r.seq === e.seq),
	);
	queuedMessages.value = [...returned, ...rest];
}

async function cancelOnServer(entry: QueuedEntry): Promise<boolean> {
	const res = await sendRpc("chat.cancel_queued", { sessionKey: entry.sessionKey, seq: entry.seq });
	return !!res?.ok;
}

export async function removeQueued(entry: QueuedEntry): Promise<boolean> {
	if (!(await cancelOnServer(entry))) return false;
	removeEntry(entry.sessionKey, entry.seq);
	return true;
}

/** Take the message back into the composer, ahead of any draft there. */
export async function editQueued(entry: QueuedEntry): Promise<boolean> {
	if (!(await removeQueued(entry))) return false;
	const input = S.chatInput as HTMLTextAreaElement | null;
	if (input) {
		const draft = input.value.trim();
		input.value = draft ? `${entry.text}\n\n${draft}` : entry.text;
		input.dispatchEvent(new Event("input"));
		input.focus();
	}
	return true;
}

/** Stop the running reply and answer this message next. */
export async function sendQueuedNow(entry: QueuedEntry): Promise<boolean> {
	// The server sends the message before it answers this call: reorder first,
	// and never put the entry back afterwards.
	const before = queuedMessages.value;
	const held = findEntry(entry.sessionKey, entry.seq);
	if (held) queuedMessages.value = [held, ...before.filter((e) => e !== held)];
	const reordered = queuedMessages.value;
	const res = await sendRpc("chat.steer", { sessionKey: entry.sessionKey, seq: entry.seq });
	if (res?.ok) return true;
	if (queuedMessages.value === reordered) queuedMessages.value = before;
	return false;
}

export type SteerOutcome = "steering" | "idle" | "attachments" | "failed";

/** Give the message to the running reply without stopping it. */
export async function steerQueued(entry: QueuedEntry): Promise<SteerOutcome> {
	const res = await sendRpc<{ injected?: boolean; reason?: string }>("chat.inject_queued", {
		sessionKey: entry.sessionKey,
		seq: entry.seq,
	});
	if (!res?.ok) return "failed";
	if (res.payload?.injected) {
		setSteering(entry.sessionKey, entry.seq, true);
		return "steering";
	}
	return res.payload?.reason === "attachments" ? "attachments" : "idle";
}

/** Apply a queue mode to an entry; `wait` leaves it queued. Returns `false` on failure. */
export async function applyQueueMode(entry: QueuedEntry, mode: QueueMode): Promise<boolean> {
	if (mode === "now") return sendQueuedNow(entry);
	if (mode === "wait") return true;
	const outcome = await steerQueued(entry);
	if (outcome === "failed") return false;
	if (outcome === "attachments") showToast(t("chat:queue.steerAttachments"), "info");
	return true;
}
