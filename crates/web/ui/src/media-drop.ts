// ── Files that go with the next message ─────────────────────

import { signal } from "@preact/signals";
import { type ApiRefusal, answerReason, fetchOrThrow } from "./refusal";
import { sessionStore } from "./stores/session-store";

export interface UploadedDocumentFile {
	display_name: string;
	stored_filename: string;
	mime_type: string;
	size_bytes?: number;
	url?: string;
}

export interface PendingAttachment {
	id: number;
	file: File;
	name: string;
	mimeType: string;
	sizeBytes: number;
	dataUrl?: string;
	/** The session whose message they go with: none before they are sent, while they follow the composer. */
	sessionKey?: string;
}

const pending = signal<readonly PendingAttachment[]>([]);
let lastId = 0;

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB
const MAX_INLINE_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB

function isImageFile(file: File): boolean {
	return file.type.split("/", 1)[0] === "image" && file.size <= MAX_INLINE_IMAGE_SIZE;
}

function readFileAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = (): void => {
			resolve(reader.result as string);
		};
		reader.onerror = (): void => {
			reject(reader.error);
		};
		reader.readAsDataURL(file);
	});
}

function addAttachment(file: File, dataUrl?: string): void {
	pending.value = [
		...pending.value,
		{
			id: ++lastId,
			file,
			name: file.name,
			mimeType: file.type || "application/octet-stream",
			sizeBytes: file.size,
			dataUrl,
		},
	];
}

/** Adds files to the next message. */
export async function attachFiles(files: Iterable<File>): Promise<void> {
	for (const file of files) {
		if (file.size > MAX_FILE_SIZE) continue;
		try {
			const dataUrl = isImageFile(file) ? await readFileAsDataUrl(file) : undefined;
			addAttachment(file, dataUrl);
		} catch (err) {
			console.warn("[media-drop] Failed to read file:", err);
		}
	}
}

/** Pasted files are attached; pasted text goes in the composer. */
export function attachPastedFiles(event: ClipboardEvent): void {
	const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.size > 0);
	if (files.length === 0) return;
	event.preventDefault();
	void attachFiles(files);
}

export function clearPendingAttachments(): void {
	pending.value = [];
}

/** Those of the session on screen. */
export function getPendingAttachments(): readonly PendingAttachment[] {
	const open = sessionStore.activeSessionKey.value;
	return pending.value.filter(({ sessionKey = open }) => sessionKey === open);
}

/** Gives the files on screen to the message that is being sent: another session must not send them too. */
export function takePendingAttachments(): readonly PendingAttachment[] {
	const sessionKey = sessionStore.activeSessionKey.value;
	const taken = new Set(getPendingAttachments());
	if (taken.size > 0) {
		pending.value = pending.value.map((attachment) =>
			taken.has(attachment) ? { ...attachment, sessionKey } : attachment,
		);
	}
	return getPendingAttachments();
}

/** Remove attachments consumed by a send without discarding newer selections. */
export function removePendingAttachments(attachments: readonly PendingAttachment[]): void {
	const consumed = new Set(attachments.map(({ id }) => id));
	pending.value = pending.value.filter(({ id }) => !consumed.has(id));
}

export function hasPendingAttachments(): boolean {
	return getPendingAttachments().length > 0;
}

function safeHeaderFilename(name: string): string {
	const safe = name.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "");
	return safe || "upload";
}

/** Throws why the file was refused. */
export async function uploadDocumentAttachment(
	attachment: PendingAttachment,
	sessionKey: string,
): Promise<UploadedDocumentFile> {
	const response = await fetchOrThrow(`/api/sessions/${encodeURIComponent(sessionKey)}/upload`, {
		method: "POST",
		headers: {
			"Content-Type": attachment.mimeType,
			"X-Filename": safeHeaderFilename(attachment.name),
		},
		body: attachment.file,
	});
	const payload = (await response.json().catch(() => null)) as UploadAnswer | null;
	if (!payload?.ok) throw new Error(answerReason(payload));
	return {
		display_name: attachment.name,
		stored_filename: typeof payload.filename === "string" ? payload.filename : safeHeaderFilename(attachment.name),
		mime_type: typeof payload.contentType === "string" ? payload.contentType : attachment.mimeType,
		size_bytes: typeof payload.size === "number" ? payload.size : attachment.sizeBytes,
		url: typeof payload.url === "string" ? payload.url : undefined,
	};
}

interface UploadAnswer extends ApiRefusal {
	ok?: boolean;
	filename?: unknown;
	contentType?: unknown;
	size?: unknown;
	url?: unknown;
}
