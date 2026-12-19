import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { DropArea, FileButton } from "../../components/ui/Files";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { type Answer, confirmAction, type Question } from "../../confirm";
import { t } from "../../i18n";
import {
	bufferDownload,
	createDirectory,
	deleteEntry,
	downloadFile,
	type FileEntry,
	isConflict,
	listEntries,
	moveEntry,
	uploadFile,
} from "./files/api";
import {
	collectDroppedContents,
	contentsFromFileList,
	type DroppedContents,
	type UploadDirectory,
	type UploadFile,
} from "./files/drop-files";
import { type EditorState, FileEditorDialog } from "./files/FileEditorDialog";
import { FilePathNav } from "./files/FilePathNav";
import { FilesTable } from "./files/FilesTable";
import { joinPath, parentPath, validName } from "./files/paths";
import { SettingsSectionPage } from "./SettingsSectionPage";

interface SaveFileHandle {
	createWritable(): Promise<WritableStream<Uint8Array>>;
}

interface SaveFilePickerWindow {
	showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveFileHandle>;
}

const MAX_BUFFERED_BROWSER_DOWNLOAD_BYTES = 64 * 1024 * 1024;

interface UploadResult {
	item: UploadFile;
	error: unknown;
}

function errorMessage(error: unknown, fallback: string): string {
	return error instanceof Error && error.message ? error.message : fallback;
}

async function uploadWithConcurrency(
	items: UploadFile[],
	destination: string,
	signal: AbortSignal,
): Promise<UploadResult[]> {
	let nextIndex = 0;
	const results: UploadResult[] = [];
	const worker = async (): Promise<void> => {
		for (;;) {
			const index = nextIndex;
			nextIndex += 1;
			if (index >= items.length) return;
			const item = items[index];
			try {
				await uploadFile(joinPath(destination, item.relativePath), item.file, false, signal);
			} catch (error) {
				results.push({ item, error });
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
	return results;
}

export function FilesSection(): VNode {
	const [currentPath, setCurrentPath] = useState("");
	const [entries, setEntries] = useState<FileEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [uploading, setUploading] = useState(false);
	const [refreshVersion, setRefreshVersion] = useState(0);
	const [editor, setEditor] = useState<EditorState | null>(null);
	const uploadActive = useRef(false);
	const uploadController = useRef<AbortController | null>(null);
	const closing = useRef(new AbortController());

	useEffect(
		() => () => {
			closing.current.abort();
			uploadController.current?.abort();
		},
		[],
	);

	/** A request can meet a conflict once the page is gone. */
	function ask(question: Question): Promise<Answer> {
		return confirmAction({ ...question, signal: closing.current.signal });
	}

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		listEntries(currentPath, controller.signal)
			.then((response) => {
				setEntries(response.entries);
				setLoading(false);
			})
			.catch((requestError: unknown) => {
				if (requestError instanceof Error && requestError.name === "AbortError") return;
				setEntries([]);
				setLoading(false);
				setError(errorMessage(requestError, t("settings:files.loadFailed")));
			});
		return () => controller.abort();
	}, [currentPath, refreshVersion]);

	function refresh(): void {
		setRefreshVersion((version) => version + 1);
	}

	async function createUploadDirectories(directories: UploadDirectory[], destination: string): Promise<string[]> {
		const failures: string[] = [];
		const ordered = directories
			.slice()
			.sort((left, right) => left.relativePath.split("/").length - right.relativePath.split("/").length);
		for (const directory of ordered) {
			try {
				await createDirectory(joinPath(destination, directory.relativePath));
			} catch (requestError) {
				if (!isConflict(requestError))
					failures.push(errorMessage(requestError, t("settings:files.createFailed", { name: directory.relativePath })));
			}
		}
		return failures;
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Uploads aggregate directory, file, conflict, and retry outcomes in one transaction.
	async function uploadContents(contents: DroppedContents, destination: string): Promise<void> {
		if (contents.files.length === 0 && contents.directories.length === 0) return;
		if (uploadActive.current) {
			setError(t("settings:files.uploadBusy"));
			return;
		}
		uploadActive.current = true;
		setUploading(true);
		const controller = new AbortController();
		uploadController.current = controller;
		setError(null);
		setStatus(t("settings:files.uploading", { count: contents.files.length }));
		try {
			const failures = await createUploadDirectories(contents.directories, destination);
			const uploadResults = await uploadWithConcurrency(contents.files, destination, controller.signal);
			let uploaded = contents.files.length - uploadResults.length;

			for (const result of uploadResults) {
				if (!isConflict(result.error)) {
					failures.push(
						errorMessage(result.error, t("settings:files.uploadFailed", { name: result.item.relativePath })),
					);
					continue;
				}
				const overwrite = await ask({
					title: t("settings:files.replaceFileTitle"),
					text: t("settings:files.replaceFileMessage", { name: result.item.relativePath }),
					confirmLabel: t("settings:files.overwrite"),
				});
				if (!overwrite) continue;
				try {
					await uploadFile(joinPath(destination, result.item.relativePath), result.item.file, true, controller.signal);
					uploaded += 1;
				} catch (requestError) {
					failures.push(
						errorMessage(requestError, t("settings:files.overwriteFailed", { name: result.item.relativePath })),
					);
				}
			}

			if (failures.length > 0) setError(failures.join(" "));
			setStatus(t("settings:files.uploadComplete", { count: uploaded }));
			refresh();
		} finally {
			uploadActive.current = false;
			uploadController.current = null;
			setUploading(false);
		}
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Editor modes share conflict handling and refresh behavior.
	async function submitEditor(): Promise<void> {
		if (!editor) return;
		setError(null);
		try {
			if (editor.kind === "new-folder") {
				if (!validName(editor.value)) {
					setError(t("settings:files.noSlashes"));
					return;
				}
				await createDirectory(joinPath(currentPath, editor.value.trim()));
				setStatus(t("settings:files.folderCreated", { name: editor.value.trim() }));
			} else {
				const destination =
					editor.kind === "rename"
						? validName(editor.value)
							? joinPath(parentPath(editor.entry.path), editor.value.trim())
							: ""
						: joinPath(editor.destination, editor.entry.name);
				if (!destination) {
					setError(t("settings:files.invalidTarget"));
					return;
				}
				try {
					await moveEntry(editor.entry.path, destination);
				} catch (requestError) {
					if (!isConflict(requestError)) throw requestError;
					if (editor.entry.kind !== "file") {
						throw new Error(t("settings:files.folderExists"));
					}
					const overwrite = await ask({
						title: t("settings:files.replaceItemTitle"),
						text: t("settings:files.replaceItemMessage", { name: destination }),
						confirmLabel: t("settings:files.replace"),
					});
					if (!overwrite) return;
					await moveEntry(editor.entry.path, destination, true);
				}
				setStatus(
					editor.kind === "rename"
						? t("settings:files.renamed", { name: editor.entry.name })
						: t("settings:files.moved", { name: editor.entry.name }),
				);
			}
			setEditor(null);
			refresh();
		} catch (requestError) {
			setError(errorMessage(requestError, t("settings:files.operationFailed")));
		}
	}

	async function removeEntry(entry: FileEntry): Promise<void> {
		const confirmed = await ask({
			title: t("settings:files.deleteTitle", { name: entry.name }),
			text: t("settings:files.deleteMessage", { name: entry.name }),
			confirmLabel: t("settings:files.delete"),
			tone: "danger",
		});
		if (!confirmed) return;
		setError(null);
		try {
			await deleteEntry(entry.path, false);
		} catch (requestError) {
			if (!(entry.kind === "directory" && isConflict(requestError))) {
				setError(errorMessage(requestError, t("settings:files.deleteNamedFailed", { name: entry.name })));
				return;
			}
			const recursive = await ask({
				title: t("settings:files.deleteFolderTitle"),
				text: t("settings:files.deleteFolderMessage", { name: entry.name }),
				confirmLabel: t("settings:files.deleteAll"),
				tone: "danger",
			});
			if (!recursive) return;
			try {
				await deleteEntry(entry.path, true);
			} catch (retryError) {
				setError(errorMessage(retryError, t("settings:files.deleteNamedFailed", { name: entry.name })));
				return;
			}
		}
		setStatus(t("settings:files.deleted", { name: entry.name }));
		refresh();
	}

	async function startDownload(entry: FileEntry): Promise<void> {
		setError(null);
		try {
			const picker = (window as unknown as SaveFilePickerWindow).showSaveFilePicker;
			if (picker) {
				const handle = await picker({ suggestedName: entry.name });
				const response = await downloadFile(entry.path);
				if (!response.body) throw new Error(t("settings:files.noStream"));
				const writable = await handle.createWritable();
				await response.body.pipeTo(writable);
				return;
			}
			const response = await downloadFile(entry.path);
			const blob = await bufferDownload(response, MAX_BUFFERED_BROWSER_DOWNLOAD_BYTES);
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.className = "hidden";
			link.href = url;
			link.download = entry.name;
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 0);
		} catch (requestError) {
			if (requestError instanceof Error && requestError.name === "AbortError") return;
			setError(errorMessage(requestError, t("settings:files.downloadNamedFailed", { name: entry.name })));
		}
	}

	async function uploadDropped(data: DataTransfer): Promise<void> {
		const destination = currentPath;
		try {
			await uploadContents(await collectDroppedContents(data), destination);
		} catch (requestError) {
			setError(errorMessage(requestError, t("settings:files.dropFailed")));
		}
	}

	const uploadPicked = (files: File[]): void => {
		void uploadContents(contentsFromFileList(files), currentPath);
	};

	return (
		<DropArea
			className="flex min-h-0 min-w-0 flex-1 flex-col"
			label={t("settings:files.dropHere")}
			disabled={uploading}
			onDrop={(data) => void uploadDropped(data)}
		>
			<SettingsSectionPage width="normal" title={t("settings:nav.items.files")} subtitle={t("settings:files.subtitle")}>
				<p className="m-0 max-w-prose text-small text-ink-muted">
					<RichText text={t("settings:files.intro")} />
				</p>

				<div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t("settings:files.fileActions")}>
					<FileButton
						variant="primary"
						multiple
						disabled={uploading}
						inputLabel={t("settings:files.chooseFiles")}
						onPick={uploadPicked}
					>
						{t("settings:files.uploadFiles")}
					</FileButton>
					<FileButton
						folder
						icon="folder"
						disabled={uploading}
						inputLabel={t("settings:files.chooseFolder")}
						onPick={uploadPicked}
					>
						{t("settings:files.uploadFolder")}
					</FileButton>
					<Button icon="plus" onClick={() => setEditor({ kind: "new-folder", value: "" })}>
						{t("settings:files.newFolder")}
					</Button>
					<Button icon="refresh" onClick={refresh}>
						{t("settings:files.refresh")}
					</Button>
				</div>

				<FilePathNav label={t("settings:files.filePath")} path={currentPath} onOpen={setCurrentPath} />

				{error ? <Notice tone="error">{error}</Notice> : null}
				{uploading ? <Loading label={status} /> : null}
				<FormMessage success={uploading ? null : status} />

				<FilesTable
					entries={entries}
					loading={loading}
					onOpenFolder={(entry) => setCurrentPath(joinPath(currentPath, entry.name))}
					onDownload={(entry) => void startDownload(entry)}
					onRename={(entry) => setEditor({ kind: "rename", entry, value: entry.name })}
					onMove={(entry) => setEditor({ kind: "move", entry, destination: currentPath, browsePath: currentPath })}
					onDelete={(entry) => void removeEntry(entry)}
				/>

				{editor ? (
					<FileEditorDialog
						state={editor}
						onChange={setEditor}
						onClose={() => setEditor(null)}
						onSubmit={() => void submitEditor()}
					/>
				) : null}
			</SettingsSectionPage>
		</DropArea>
	);
}
