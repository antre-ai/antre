import { reasonOf } from "../../../refusal";
import { createDirectory, isConflict, uploadFile } from "./api";
import type { UploadDirectory, UploadFile } from "./drop-files";
import { joinPath } from "./paths";

const PARALLEL_UPLOADS = 4;

interface RefusedFile {
	item: UploadFile;
	error: unknown;
}

/** What could not be uploaded, for the page. */
export interface UploadFailure {
	name: string;
	reason: string;
}

/** Sends the files, a few at a time, and gives back the ones that did not go through, in their order. */
export async function uploadFiles(
	items: UploadFile[],
	destination: string,
	signal: AbortSignal,
	overwrite = false,
): Promise<RefusedFile[]> {
	let nextIndex = 0;
	const errors = new Map<UploadFile, unknown>();
	const worker = async (): Promise<void> => {
		for (;;) {
			const index = nextIndex;
			nextIndex += 1;
			if (index >= items.length) return;
			const item = items[index];
			try {
				await uploadFile(joinPath(destination, item.relativePath), item.file, overwrite, signal);
			} catch (error) {
				errors.set(item, error);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, items.length) }, worker));
	return items.filter((item) => errors.has(item)).map((item) => ({ item, error: errors.get(item) }));
}

/** Creates the folders, parents first. One that is already there is not a failure. */
export async function createFolders(
	directories: UploadDirectory[],
	destination: string,
	signal: AbortSignal,
): Promise<UploadFailure[]> {
	const failures: UploadFailure[] = [];
	const ordered = directories
		.slice()
		.sort((left, right) => left.relativePath.split("/").length - right.relativePath.split("/").length);
	for (const { relativePath } of ordered) {
		if (signal.aborted) break;
		try {
			await createDirectory(joinPath(destination, relativePath));
		} catch (error) {
			if (!isConflict(error)) failures.push({ name: relativePath, reason: reasonOf(error) });
		}
	}
	return failures;
}
