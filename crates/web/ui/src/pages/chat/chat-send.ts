// ── Chat send logic ──────────────────────────────────────────

import { scrollChatToBottom } from "../../chat-ui";
import { CHAT_SEND_TIMEOUT_MS, sendRpc, warmAudioPlayback } from "../../helpers";
import { t } from "../../i18n";
import {
	getPendingAttachments,
	hasPendingAttachments,
	type PendingAttachment,
	removePendingAttachments,
	returnPendingAttachments,
	type UploadedDocumentFile,
	uploadDocumentAttachment,
} from "../../media-drop";
import { setSessionModel } from "../../models";
import { withReason } from "../../refusal";
import {
	addSessionSendError,
	bumpSessionCount,
	cacheOutgoingUserMessage,
	clearSessionSendErrors,
	seedSessionPreviewFromUserText,
	setSessionActiveRunId,
	setSessionReplying,
} from "../../sessions";
import * as S from "../../state";
import { modelStore } from "../../stores/model-store";
import { type SendError, sessionStore } from "../../stores/session-store";
import type { RpcResponse } from "../../types/rpc";
import { showToast } from "../../ui";
import { maybeRefreshFullContext } from "./ContextDialogs";
import { withElementContext } from "./canvas/prompts";
import { elementContexts, takeElementContexts } from "./canvas/store";
import { type CommandPlace, commandPlace } from "./command-place";
import { forgetDraft, loadDraft, saveDraft } from "./composer-drafts";
import { expandCustomCommand, findCustomCommand, refreshCustomCommands } from "./custom-commands";
import { closeMentions } from "./FileMentions";
import {
	applyQueueMode,
	enqueueMessage,
	holdSentMessage,
	isQueueWaitReason,
	type QueuedEntry,
	type QueueMode,
	queueModeFailure,
	takeUnsent,
} from "./queue";
import { sessionAccount } from "./SessionAccount";
import { slashHideMenu } from "./SlashMenu";
import { setComposerStopButton } from "./send-button";
import {
	handleSlashCommand,
	isBuiltinSlashCommand,
	parseSlashCommand,
	shouldHandleSlashLocally,
} from "./slash-commands";
import { sendErrorNotice, type UserMessageFields, userRow } from "./transcript/actions";
import { localItemId, type UserItem } from "./transcript/model";
import { appendItem, insertItem, removeItem, removeItems } from "./transcript/store";
import { takeVoiceNoteForSend, type VoiceNoteSend, voiceNoteBusy } from "./VoiceNote";

// ── Types ────────────────────────────────────────────────────

export interface ChatSendParams {
	text?: string;
	content?: ChatContentPart[];
	_document_files?: UploadedDocumentFile[];
	_session_key?: string;
	_seq: number;
	model?: string;
	/** Account of the model's provider; absent is Automatic. */
	accountId?: string;
}

export type ChatContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

interface PendingImageAttachment extends PendingAttachment {
	dataUrl: string;
}

export interface ChatSendPayload {
	runId?: string;
	queued?: boolean;
	reason?: string;
}

function forActiveSession<T>(sessionKey: string, action: () => T): T | undefined {
	if (S.activeSessionKey === sessionKey) return action();
}

function handleChatSendFailure(sessionKey: string, error: SendError): void {
	setSessionReplying(sessionKey, false);
	addSessionSendError(sessionKey, error);
	forActiveSession(sessionKey, () => {
		setComposerStopButton(false, sessionKey);
		insertItem(sendErrorNotice(error), "after", error.user?.id ?? "");
	});
}

/** Take the error `id` out of the session and its thread, or all of them. */
function forgetSendErrors(sessionKey: string, id?: string): void {
	clearSessionSendErrors(sessionKey, id);
	forActiveSession(sessionKey, () => {
		removeItems(
			(item) => item.kind === "notice" && item.className === "chat-send-error" && (id === undefined || item.id === id),
		);
	});
}

/** The server puts a message it accepts after the others: so does the thread. */
function moveToEnd(row: UserItem): void {
	removeItems((item) => item.kind === "user" && item.seq !== undefined && item.seq === row.seq);
	appendItem(row);
	scrollChatToBottom(true);
}

// ── Auto-resize ─────────────────────────────────────────────

function chatAutoResize(): void {
	if (!S.chatInput) return;
	S.chatInput.style.height = "auto";
	S.chatInput.style.height = `${Math.min(S.chatInput.scrollHeight, 120)}px`;
}

// ── Slash command integration ───────────────────────────────

/** The files stay in the composer: they go with the next message. */
function tryHandleLocalSlashCommand(text: string): boolean {
	if (text.charAt(0) !== "/") return false;
	const slash = parseSlashCommand(text);
	if (!(slash && shouldHandleSlashLocally(slash.name, slash.args))) return false;
	(S.chatInput as HTMLTextAreaElement).value = "";
	saveDraft(S.activeSessionKey, "");
	chatAutoResize();
	slashHideMenu();
	handleSlashCommand(slash.name, slash.args);
	return true;
}

/**
 * `/name args` for a command file: send its expanded prompt (shown as typed),
 * with the command's model and tool limit for that turn only.
 */
async function trySendCustomCommand(
	text: string,
	attachments: readonly PendingAttachment[],
	place: CommandPlace,
	mode: QueueMode,
	voice: VoiceNoteSend | null,
	leftComposer: () => void,
): Promise<boolean> {
	const sessionKey = place.key;
	const slash = text.charAt(0) === "/" ? parseSlashCommand(text) : null;
	if (!slash || isBuiltinSlashCommand(slash.name)) return false;
	if (!findCustomCommand(slash.name)) await refreshCustomCommands(sessionKey);
	if (!findCustomCommand(slash.name)) return false;
	slashHideMenu();
	let expanded: Awaited<ReturnType<typeof expandCustomCommand>>;
	try {
		expanded = await expandCustomCommand(sessionKey, slash.name, slash.args);
	} catch (cause) {
		const failed = t("chat:slash.customFailed", { name: slash.name });
		place.say("error", withReason(failed, cause));
		return true;
	}
	await dispatchChatMessage({
		sessionKey,
		text: expanded.prompt,
		displayText: text,
		attachments,
		queueMode: mode,
		display: voiceDisplay(voice),
		extraParams: {
			...(voice?.extraParams || {}),
			...(expanded.model ? { model: expanded.model } : {}),
			...(expanded.allowedTools.length > 0 ? { _tool_policy: { allow: expanded.allowedTools } } : {}),
		},
		onPrepared: () => {
			rememberChatHistory(text);
			leftComposer();
		},
	});
	return true;
}

function voiceDisplay(voice: VoiceNoteSend | null): Partial<UserMessageFields> | undefined {
	return voice ? { audioSrc: voice.audioSrc, footnote: voice.footnote } : undefined;
}

/** The recording the user chose to attach to this message, if any. */
async function attachedVoiceNote(sessionKey: string): Promise<VoiceNoteSend | null> {
	try {
		return await takeVoiceNoteForSend(sessionKey);
	} catch (cause) {
		showToast(withReason(t("chat:voiceNote.attachFailed"), cause), "error");
		return null;
	}
}

// ── History navigation ──────────────────────────────────────

export function handleHistoryUp(): void {
	if (S.chatHistory.length === 0) return;
	if (S.chatHistoryIdx === -1) {
		S.setChatHistoryDraft((S.chatInput as HTMLTextAreaElement).value);
		S.setChatHistoryIdx(S.chatHistory.length - 1);
	} else if (S.chatHistoryIdx > 0) S.setChatHistoryIdx(S.chatHistoryIdx - 1);
	(S.chatInput as HTMLTextAreaElement).value = S.chatHistory[S.chatHistoryIdx];
	chatAutoResize();
}

export function handleHistoryDown(): void {
	if (S.chatHistoryIdx === -1) return;
	if (S.chatHistoryIdx < S.chatHistory.length - 1) {
		S.setChatHistoryIdx(S.chatHistoryIdx + 1);
		(S.chatInput as HTMLTextAreaElement).value = S.chatHistory[S.chatHistoryIdx];
	} else {
		S.setChatHistoryIdx(-1);
		(S.chatInput as HTMLTextAreaElement).value = S.chatHistoryDraft;
	}
	chatAutoResize();
}

// ── Send helpers ────────────────────────────────────────────

function rememberChatHistory(text: string): void {
	if (!text) return;
	S.chatHistory.push(text);
	if (S.chatHistory.length > 200) S.setChatHistory(S.chatHistory.slice(-200));
	localStorage.setItem("antre-chat-history", JSON.stringify(S.chatHistory));
}

/** Takes `text`, which was sent, out of the composer. What was typed while its files went up, or elsewhere, stays. */
function resetComposerAfterSend(sessionKey: string, text: string): void {
	forgetDraft(sessionKey, text);
	const input = S.chatInput;
	if (!input || S.activeSessionKey !== sessionKey || input.value.trim() !== text) return;
	S.setChatHistoryIdx(-1);
	S.setChatHistoryDraft("");
	input.value = "";
	closeMentions();
	chatAutoResize();
	if (window.innerWidth < 768) input.blur();
}

function normalizeOutgoingText(text: string, hasAttachments: boolean): string {
	if (!(S.commandModeEnabled && text && !hasAttachments)) return text;
	const parsed = parseSlashCommand(text);
	if (parsed && parsed.name === "sh") return text;
	return `/sh ${text}`;
}

function applySelectedModelToChatParams(chatParams: ChatSendParams, sessionKey: string): void {
	const effectiveId = modelStore.effectiveModelId.value;
	if (!effectiveId) return;
	chatParams.model = effectiveId;
	setSessionModel(sessionKey, effectiveId);
	const account = sessionAccount(sessionStore.getByKey(sessionKey));
	if (account) chatParams.accountId = account;
}

function handleChatSendRpcResponse(
	res: RpcResponse<ChatSendPayload>,
	row: UserItem | null,
	sessionKey: string,
	queued: { seq: number; text: string; content?: unknown[] },
	queueMode: QueueMode,
	sendAgain: (errorId: string) => void,
): void {
	if (res.ok && res.payload?.runId) setSessionActiveRunId(sessionKey, res.payload.runId);
	if (res.payload?.queued) {
		const entry = markMessageQueued(row?.id ?? null, sessionKey, queued, res.payload.reason);
		if (queueMode !== "wait") {
			applyQueueMode(entry, queueMode).catch((cause) => showToast(queueModeFailure(queueMode, cause), "error"));
		}
		return;
	}
	if (!res.ok && res.error) {
		const id = localItemId("send-error");
		handleChatSendFailure(sessionKey, {
			id,
			message: withReason(t("chat:sendFailed"), res.error),
			user: row ?? undefined,
			sendAgain: () => sendAgain(id),
		});
	}
}

/** Upload the attachments and fold them into the send params. */
async function attachFilesTo(
	params: ChatSendParams,
	text: string,
	sessionKey: string,
	attachments: readonly PendingAttachment[],
): Promise<{ images: PendingImageAttachment[]; documents: UploadedDocumentFile[] }> {
	if (attachments.length === 0) return { images: [], documents: [] };
	const images = attachments.filter((attachment): attachment is PendingImageAttachment => Boolean(attachment.dataUrl));
	const pendingDocuments = attachments.filter((attachment) => !attachment.dataUrl);
	const documents = await Promise.all(
		pendingDocuments.map((attachment) => uploadDocumentAttachment(attachment, sessionKey)),
	);
	const content: ChatContentPart[] = [];
	if (text) content.push({ type: "text", text });
	for (const img of images) content.push({ type: "image_url", image_url: { url: img.dataUrl } });
	if (content.length > 0) {
		params.content = content;
		delete params.text;
	}
	if (documents.length > 0) params._document_files = documents;
	removePendingAttachments(attachments);
	return { images, documents };
}

/** The server queued the message behind the running reply: move it to the tray. */
function markMessageQueued(
	userItemId: string | null,
	sessionKey: string,
	sent: { seq: number; text: string; content?: unknown[] },
	reason?: string,
): QueuedEntry {
	if (userItemId) removeItem(userItemId);
	const entry: QueuedEntry = { ...sent, sessionKey, reason: isQueueWaitReason(reason) ? reason : undefined };
	holdSentMessage(entry);
	return entry;
}

export interface OutgoingMessage {
	sessionKey: string;
	/** Text sent to the model. */
	text: string;
	/** Text shown in the transcript when it differs (e.g. `/sh` wrapping). */
	displayText?: string;
	/** Files that go with the message. */
	attachments?: readonly PendingAttachment[];
	/** Extra `chat.send` params (`_input_medium`, `_audio_filename`, ...). */
	extraParams?: Record<string, unknown>;
	/** How the user message is shown; `false` sends without showing one. */
	display?: Partial<UserMessageFields> | false;
	/** Runs once attachments uploaded, before `chat.send` (clear the composer here). */
	onPrepared?: () => void;
	/** If a reply is running and the server queues the message, what to do with it. */
	queueMode?: QueueMode;
}

/**
 * The one path every outgoing chat message takes: composer, voice input,
 * edit-and-resend. It renders the user message, keeps the session
 * bookkeeping in step and sends `chat.send`.
 */
export async function dispatchChatMessage(msg: OutgoingMessage): Promise<RpcResponse<ChatSendPayload>> {
	const { sessionKey } = msg;
	S.setChatSeq(S.chatSeq + 1);
	const params: ChatSendParams = { text: msg.text, _seq: S.chatSeq, ...(msg.extraParams || {}) };
	params._session_key = sessionKey;
	const shown = msg.displayText === undefined ? msg.text : msg.displayText;
	const files = msg.attachments ? await attachFilesTo(params, msg.text, sessionKey, msg.attachments) : null;
	msg.onPrepared?.();
	const row =
		msg.display === false
			? null
			: userRow({
					text: shown,
					seq: params._seq,
					images: files?.images.map((img) => ({ dataUrl: img.dataUrl, name: img.name || "image" })),
					documents: files?.documents,
					...(msg.display || {}),
				});
	if (row) {
		forActiveSession(sessionKey, () => {
			appendItem(row);
			scrollChatToBottom(true);
		});
	}
	// A custom command's own model applies to its turn only.
	if (!params.model) applySelectedModelToChatParams(params, sessionKey);
	bumpSessionCount(sessionKey, 1);
	cacheOutgoingUserMessage(sessionKey, params);
	seedSessionPreviewFromUserText(sessionKey, shown || msg.text);
	const submit = async (again = false): Promise<RpcResponse<ChatSendPayload>> => {
		// While a run waits for quota the message only joins the queue.
		if (!sessionStore.getByKey(sessionKey)?.quotaWait.peek()) {
			setSessionReplying(sessionKey, true);
			forActiveSession(sessionKey, () => setComposerStopButton(true, sessionKey));
		}
		let res: RpcResponse<ChatSendPayload>;
		try {
			res = await sendRpc<ChatSendPayload>("chat.send", params, CHAT_SEND_TIMEOUT_MS);
		} catch {
			res = { ok: false, error: { code: "UNAVAILABLE", message: t("common:errors.requestFailed") } };
		}
		const sent = { seq: params._seq, text: shown || msg.text, content: params.content };
		// Sending one refused message again says nothing of the others.
		if (res.ok && !again) forgetSendErrors(sessionKey);
		handleChatSendRpcResponse(res, row, sessionKey, sent, msg.queueMode ?? "wait", (errorId) => {
			forgetSendErrors(sessionKey, errorId);
			if (row) forActiveSession(sessionKey, () => moveToEnd(row));
			void submit(true);
		});
		forActiveSession(sessionKey, () => maybeRefreshFullContext());
		return res;
	};
	return submit();
}

// ── Main sendChat function ──────────────────────────────────

interface OutgoingDraft {
	text: string;
	attachments: readonly PendingAttachment[];
	/** Its text is in the composer no more. */
	wasQueued?: boolean;
}

/**
 * The message that leaves the composer of a session, one at a time. Its text is null once it is out of the composer:
 * until then, a failed upload gives it back by leaving it there.
 */
const sending = new Map<string, { text: string | null; attachments: readonly PendingAttachment[] }>();

/** Send the composer's message; `mode` applies when a reply is already running. */
export function sendChat(mode: QueueMode = "wait"): void {
	void sendChatAsync(mode);
}

/** The message typed while the files of the one before go up. */
function holdUntilUploaded(sessionKey: string, text: string, mode: QueueMode): void {
	const before = sending.get(sessionKey);
	const attachments = getPendingAttachments().filter((attachment) => !before?.attachments.includes(attachment));
	// A second press, on the message that is going.
	if (attachments.length === 0 && (!text || text === before?.text)) return;
	S.setChatSeq(S.chatSeq + 1);
	enqueueMessage({ seq: S.chatSeq, sessionKey, text, unsent: { attachments, mode } });
	removePendingAttachments(attachments);
	resetComposerAfterSend(sessionKey, text);
}

/** A message did not leave: the next ones go back to the composer with it, for the user to send again. */
function returnUnsent(sessionKey: string, failedText: string | undefined): void {
	const unsent = takeUnsent(sessionKey);
	if (unsent.length === 0 && failedText === undefined) return;
	returnPendingAttachments(unsent.flatMap((entry) => entry.unsent?.attachments ?? []));
	const isOpen = S.chatInput && S.activeSessionKey === sessionKey;
	const draft = isOpen ? (S.chatInput as HTMLTextAreaElement).value : loadDraft(sessionKey);
	const text = [failedText, draft.trim(), ...unsent.map((entry) => entry.text)].filter(Boolean).join("\n\n");
	if (isOpen) {
		(S.chatInput as HTMLTextAreaElement).value = text;
		chatAutoResize();
	}
	saveDraft(sessionKey, text);
}

async function sendUnsent(sessionKey: string): Promise<void> {
	const [next, ...others] = takeUnsent(sessionKey);
	for (const entry of others) enqueueMessage(entry);
	if (!next?.unsent) return;
	const { attachments, mode } = next.unsent;
	returnPendingAttachments(attachments);
	await sendMessage(commandPlace(sessionKey), { text: next.text, attachments, wasQueued: true }, mode);
}

async function sendMessage(place: CommandPlace, draft: OutgoingDraft, mode: QueueMode): Promise<void> {
	const { text, attachments } = draft;
	const sessionKey = place.key;
	const current = { text: text as string | null, attachments };
	sending.set(sessionKey, current);
	const leftComposer = (): void => {
		current.text = null;
		resetComposerAfterSend(sessionKey, text);
	};
	let sent = true;
	try {
		const voice = await attachedVoiceNote(sessionKey);
		if (await trySendCustomCommand(text, attachments, place, mode, voice, leftComposer)) return;
		const contexts = elementContexts.value;
		const outgoingText = withElementContext(normalizeOutgoingText(text, attachments.length > 0), contexts);
		await dispatchChatMessage({
			sessionKey,
			text: outgoingText,
			displayText: withElementContext(text, contexts),
			attachments,
			queueMode: mode,
			extraParams: voice?.extraParams,
			display: voiceDisplay(voice),
			// After a successful upload only: a failed one keeps the typed text.
			onPrepared: () => {
				rememberChatHistory(text);
				takeElementContexts();
				leftComposer();
			},
		});
	} catch (cause) {
		sent = false;
		place.say("error", withReason(t("chat:media.uploadFailed"), cause));
	} finally {
		sending.delete(sessionKey);
		if (sent) void sendUnsent(sessionKey);
		else returnUnsent(sessionKey, draft.wasQueued ? text : undefined);
	}
}

async function sendChatAsync(mode: QueueMode): Promise<void> {
	const place = commandPlace();
	// The composer belongs to a voice note until it is transcribed or cancelled.
	if (voiceNoteBusy()) return;
	const text = (S.chatInput as HTMLTextAreaElement).value.trim();
	if (!((text || hasPendingAttachments()) && S.connected)) return;
	if (sending.has(place.key)) {
		holdUntilUploaded(place.key, text, mode);
		return;
	}
	if (tryHandleLocalSlashCommand(text)) return;
	warmAudioPlayback();
	await sendMessage(place, { text, attachments: getPendingAttachments() }, mode);
}

export { chatAutoResize };
