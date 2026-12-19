import { localizedApiErrorMessage } from "../../../helpers";
import { t } from "../../../i18n";
import { parentPath } from "./paths";

export type FileEntryKind = "file" | "directory" | "other";

export interface FileEntry {
	name: string;
	path: string;
	kind: FileEntryKind;
	sizeBytes: number | null;
	modifiedAt: string | null;
}

export interface FileEntriesResponse {
	path: string;
	entries: FileEntry[];
}

export class FilesApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "FilesApiError";
		this.status = status;
	}
}

function pathHeader(path: string): string {
	const bytes = new TextEncoder().encode(path);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `base64url:${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

async function responseError(response: Response, fallback: string): Promise<FilesApiError> {
	const text = (await response.text().catch(() => "")).trim();
	let message = text || fallback;
	try {
		message = localizedApiErrorMessage(JSON.parse(text), fallback);
	} catch {
		// A plain text answer is already suitable for display.
	}
	return new FilesApiError(response.status, message);
}

async function requireOk(response: Response, fallback: string): Promise<Response> {
	if (!response.ok) throw await responseError(response, fallback);
	return response;
}

export function isConflict(error: unknown): error is FilesApiError {
	return error instanceof FilesApiError && error.status === 409;
}

/** Why a request failed, for the page. `fetch` itself only fails with the words of the browser, in English. */
export function failureReason(error: unknown): string {
	if (error instanceof TypeError || !(error instanceof Error) || !error.message) {
		return t("common:errors.serverUnreachableHint");
	}
	return error.message;
}

export async function listEntries(path: string, signal?: AbortSignal): Promise<FileEntriesResponse> {
	const response = await fetch("/api/files/entries", {
		headers: { "X-Antre-File-Path": pathHeader(path) },
		signal,
	});
	await requireOk(response, t("settings:files.loadFailed"));
	return (await response.json()) as FileEntriesResponse;
}

/** What has this path, or null when nothing has. Some servers do not tell "Docs" from "docs". */
export async function kindAt(path: string): Promise<FileEntryKind | null> {
	const { entries } = await listEntries(parentPath(path));
	const name = path.split("/").pop() ?? "";
	const found =
		entries.find((entry) => entry.name === name) ??
		entries.find((entry) => entry.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0);
	return found?.kind ?? null;
}

export async function uploadFile(path: string, file: File, overwrite = false, signal?: AbortSignal): Promise<void> {
	const headers: Record<string, string> = {
		"Content-Type": file.type || "application/octet-stream",
		"X-Antre-File-Path": pathHeader(path),
	};
	if (overwrite) headers["X-Antre-Overwrite"] = "true";
	const response = await fetch("/api/files/content", {
		method: "PUT",
		headers,
		body: file,
		signal,
	});
	await requireOk(response, t("settings:files.uploadFailed", { name: file.name }));
}

export async function downloadFile(path: string): Promise<Response> {
	const response = await fetch("/api/files/content", {
		headers: { "X-Antre-File-Path": pathHeader(path) },
	});
	return requireOk(response, t("settings:files.downloadFailed"));
}

export async function bufferDownload(response: Response, maxBytes: number): Promise<Blob> {
	const declaredSize = Number(response.headers.get("Content-Length"));
	if (!Number.isSafeInteger(declaredSize) || declaredSize < 0 || declaredSize > maxBytes) {
		throw new Error(t("settings:files.cannotBuffer"));
	}
	if (!response.body) throw new Error(t("settings:files.noStream"));

	const reader = response.body.getReader();
	const chunks: BlobPart[] = [];
	let received = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		received += value.byteLength;
		if (received > maxBytes) {
			await reader.cancel();
			throw new Error(t("settings:files.cannotBuffer"));
		}
		chunks.push(new Uint8Array(value).buffer);
	}
	return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "application/octet-stream" });
}

export async function createDirectory(path: string): Promise<void> {
	const response = await fetch("/api/files/directories", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ path }),
	});
	await requireOk(response, t("settings:files.createFolderFailed"));
}

export async function moveEntry(source: string, destination: string, overwrite = false): Promise<void> {
	const response = await fetch("/api/files/move", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ source, destination, overwrite }),
	});
	await requireOk(response, t("settings:files.moveFailed"));
}

export async function deleteEntry(path: string, recursive: boolean): Promise<void> {
	const response = await fetch("/api/files/entries", {
		method: "DELETE",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ path, recursive }),
	});
	await requireOk(response, t("settings:files.deleteFailed"));
}
