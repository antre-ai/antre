import type { ComponentChildren, VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Disclosure } from "../../components/ui/Disclosure";
import { RetryNotice } from "../../components/ui/Failures";
import { DropArea, FileButton } from "../../components/ui/Files";
import { IconButton } from "../../components/ui/IconButton";
import { Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { type Answer, confirmAction, type Question } from "../../confirm";
import { t } from "../../i18n";
import { reasonOf } from "../../refusal";
import { showToast } from "../../ui";
import {
	bufferDownload,
	deleteEntry,
	downloadFile,
	type FileEntry,
	isConflict,
	kindAt,
	listEntries,
} from "./files/api";
import { collectDroppedContents, contentsFromFileList, type DroppedContents } from "./files/drop-files";
import { type EditorTask, FileEditorDialog } from "./files/FileEditorDialog";
import { FilePathNav } from "./files/FilePathNav";
import { FilesTable } from "./files/FilesTable";
import { joinPath } from "./files/paths";
import { createFolders, type UploadFailure, uploadFiles } from "./files/uploads";

interface SaveFileHandle {
	createWritable(): Promise<WritableStream<Uint8Array>>;
}

interface SaveFilePickerWindow {
	showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveFileHandle>;
}

const MAX_BUFFERED_BROWSER_DOWNLOAD_BYTES = 64 * 1024 * 1024;

interface Failure {
	/** What failed. */
	title: string;
	/** Why, or each of the things that failed. */
	reason?: ComponentChildren;
}

function uploadFailure(failures: UploadFailure[]): Failure {
	return {
		title: t("settings:files.uploadFailures", { count: failures.length }),
		reason: (
			<ul className="m-0 max-h-40 list-none overflow-y-auto p-0">
				{failures.map(({ name, reason }) => (
					<li key={name}>{t("settings:files.failureLine", { name, reason })}</li>
				))}
			</ul>
		),
	};
}

export function FilesSection(): VNode {
	const [currentPath, setCurrentPath] = useState("");
	/** Null until the folder on screen is loaded. */
	const [entries, setEntries] = useState<FileEntry[] | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [failure, setFailure] = useState<Failure | null>(null);
	const [uploadingCount, setUploadingCount] = useState<number | null>(null);
	const [editor, setEditor] = useState<EditorTask | null>(null);
	const uploadController = useRef<AbortController | null>(null);
	const listController = useRef<AbortController | null>(null);
	/** For what ends once one has opened another folder. */
	const shownPath = useRef(currentPath);
	const closing = useRef(new AbortController());
	const uploading = uploadingCount !== null;

	useEffect(
		() => () => {
			closing.current.abort();
			uploadController.current?.abort();
			listController.current?.abort();
		},
		[],
	);

	/** A request can meet a conflict once the page is gone. */
	function ask(question: Question): Promise<Answer> {
		return confirmAction({ ...question, signal: closing.current.signal });
	}

	async function askReplaceOne(name: string): Promise<boolean> {
		const answer = await ask({
			title: t("settings:files.replaceTitle", { name }),
			text: t("settings:files.replaceMessage"),
			confirmLabel: t("settings:files.replace"),
			tone: "danger",
		});
		return answer !== null;
	}

	/** Reads the folder on screen again. What is there stays until the answer, and if it fails. */
	async function refresh(): Promise<void> {
		if (closing.current.signal.aborted) return;
		listController.current?.abort();
		const controller = new AbortController();
		listController.current = controller;
		setLoading(true);
		try {
			const response = await listEntries(shownPath.current, controller.signal);
			setEntries(response.entries);
			setLoadError(null);
		} catch (refusal) {
			if (controller.signal.aborted) return;
			setLoadError(reasonOf(refusal));
		}
		setLoading(false);
	}

	useEffect(() => {
		void refresh();
	}, [currentPath]);

	function openFolder(path: string): void {
		setFailure(null);
		if (path === currentPath) {
			void refresh();
			return;
		}
		shownPath.current = path;
		setLoadError(null);
		setEntries(null);
		setCurrentPath(path);
	}

	/** Whether to lose the file that has this path. Only a file can be replaced: the refusal stands for anything else. */
	async function askReplace(path: string, refusal: unknown): Promise<boolean> {
		const kind = await kindAt(path).catch(() => null);
		if (kind === "directory" || kind === "other") throw refusal;
		return askReplaceOne(path);
	}

	/** One question, however many files are already there. */
	async function askReplaceAll(names: string[]): Promise<boolean> {
		const answer = await ask({
			title: t("settings:files.replaceAllTitle", { count: names.length }),
			text: (
				<>
					<p>{t("settings:files.replaceAllMessage")}</p>
					<ul className="m-0 max-h-40 list-none overflow-y-auto p-0">
						{names.map((name) => (
							<li key={name} className="break-all">
								{name}
							</li>
						))}
					</ul>
				</>
			),
			confirmLabel: t("settings:files.replaceAll"),
			cancelLabel: t("settings:files.keepExisting"),
			tone: "danger",
		});
		return answer !== null;
	}

	/** Asks whether to lose the files that are already there, then sends again the ones to replace. */
	async function replaceRefused(
		refused: Awaited<ReturnType<typeof uploadFiles>>,
		destination: string,
		signal: AbortSignal,
	): Promise<{ replaced: number; failures: UploadFailure[] }> {
		const failures: UploadFailure[] = [];
		const taken: typeof refused = [];
		const kinds = await Promise.all(
			refused.map(({ item, error }) =>
				isConflict(error) ? kindAt(joinPath(destination, item.relativePath)).catch(() => null) : "other",
			),
		);
		refused.forEach((file, index) => {
			// Only a file can be replaced.
			if (kinds[index] === "directory" || kinds[index] === "other") {
				failures.push({ name: file.item.relativePath, reason: reasonOf(file.error) });
			} else taken.push(file);
		});
		if (taken.length === 0) return { replaced: 0, failures };
		const names = taken.map(({ item }) => item.relativePath);
		const confirmed = names.length === 1 ? await askReplaceOne(names[0]) : await askReplaceAll(names);
		if (!confirmed) return { replaced: 0, failures };
		const stillRefused = await uploadFiles(
			taken.map(({ item }) => item),
			destination,
			signal,
			true,
		);
		failures.push(...stillRefused.map(({ item, error }) => ({ name: item.relativePath, reason: reasonOf(error) })));
		return { replaced: taken.length - stillRefused.length, failures };
	}

	async function uploadContents({ files, directories }: DroppedContents, destination: string): Promise<void> {
		if (files.length === 0 && directories.length === 0) return;
		if (uploadController.current) {
			showToast(t("settings:files.uploadBusy"), "warning");
			return;
		}
		const controller = new AbortController();
		uploadController.current = controller;
		setFailure(null);
		setUploadingCount(files.length);
		try {
			const folderFailures = await createFolders(directories, destination, controller.signal);
			const refused = await uploadFiles(files, destination, controller.signal);
			const { replaced, failures } = await replaceRefused(refused, destination, controller.signal);
			const uploaded = files.length - refused.length + replaced;
			if (controller.signal.aborted && uploaded < files.length) {
				showToast(t("settings:files.uploadStopped", { sent: uploaded, total: files.length }), "warning");
				return;
			}
			const allFailures = [...folderFailures, ...failures];
			if (allFailures.length > 0) setFailure(uploadFailure(allFailures));
			if (uploaded > 0) {
				showToast(t("settings:files.uploadComplete", { count: uploaded }), "success");
			} else if (files.length === 0 && folderFailures.length === 0 && !controller.signal.aborted) {
				showToast(t("settings:files.folderCreated", { name: directories[0].relativePath.split("/")[0] }), "success");
			}
			void refresh();
		} finally {
			uploadController.current = null;
			setUploadingCount(null);
		}
	}

	async function removeEntry(entry: FileEntry): Promise<void> {
		const { name } = entry;
		const folder = entry.kind === "directory";
		const confirmed = await ask({
			title: t("settings:files.deleteTitle", { name }),
			text: t(folder ? "settings:files.deleteFolderMessage" : "settings:files.deleteMessage"),
			confirmLabel: t(folder ? "settings:files.deleteFolder" : "settings:files.deleteFile"),
			tone: "danger",
		});
		if (!confirmed) return;
		setFailure(null);
		try {
			await deleteEntry(entry.path, folder);
		} catch (refusal) {
			setFailure({ title: t("settings:files.deleteNamedFailed", { name }), reason: reasonOf(refusal) });
			return;
		}
		showToast(t("settings:files.deleted", { name }), "success");
		await refresh();
	}

	async function startDownload(entry: FileEntry): Promise<void> {
		setFailure(null);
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
		} catch (refusal) {
			if (refusal instanceof Error && refusal.name === "AbortError") return;
			setFailure({
				title: t("settings:files.downloadNamedFailed", { name: entry.name }),
				reason: reasonOf(refusal),
			});
		}
	}

	async function uploadDropped(data: DataTransfer): Promise<void> {
		const destination = currentPath;
		try {
			await uploadContents(await collectDroppedContents(data), destination);
		} catch (refusal) {
			setFailure({ title: t("settings:files.dropFailed"), reason: reasonOf(refusal) });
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
			<Page
				scrolls
				width="normal"
				title={t("settings:nav.items.files")}
				subtitle={t("settings:files.subtitle")}
				actions={
					<>
						<Button icon="plus" onClick={() => setEditor({ kind: "new-folder" })}>
							{t("settings:files.newFolder")}
						</Button>
						<FileButton
							folder
							icon="folder"
							disabled={uploading}
							inputLabel={t("settings:files.chooseFolder")}
							onPick={uploadPicked}
						>
							{t("settings:files.uploadFolder")}
						</FileButton>
						<FileButton
							variant="primary"
							multiple
							disabled={uploading}
							inputLabel={t("settings:files.chooseFiles")}
							onPick={uploadPicked}
						>
							{t("settings:files.uploadFiles")}
						</FileButton>
					</>
				}
			>
				<div className="flex min-w-0 items-center justify-between gap-2">
					<FilePathNav label={t("settings:files.filePath")} path={currentPath} onOpen={openFolder} />
					<IconButton
						icon="refresh"
						label={t("settings:files.refresh")}
						busy={loading && entries !== null}
						onClick={() => void refresh()}
					/>
				</div>

				{uploading ? <Loading label={t("settings:files.uploading", { count: uploadingCount })} /> : null}
				{failure ? (
					<Notice tone="error" title={failure.title}>
						{failure.reason}
					</Notice>
				) : null}
				{loadError ? (
					<RetryNotice title={t("settings:files.loadFailed")} retrying={loading} onRetry={() => void refresh()}>
						{loadError}
					</RetryNotice>
				) : null}

				{loadError && !entries ? null : (
					<FilesTable
						entries={entries}
						onOpenFolder={(entry) => openFolder(joinPath(currentPath, entry.name))}
						onDownload={(entry) => void startDownload(entry)}
						onRename={(entry) => setEditor({ kind: "rename", entry })}
						onMove={(entry) => setEditor({ kind: "move", entry })}
						onDelete={(entry) => void removeEntry(entry)}
					/>
				)}

				<Disclosure label={t("settings:files.whereTitle")}>
					<p className="m-0 max-w-prose text-small text-ink-muted">
						<RichText text={t("settings:files.intro")} />
					</p>
				</Disclosure>

				{editor ? (
					<FileEditorDialog
						task={editor}
						folder={currentPath}
						askReplace={askReplace}
						onClose={() => setEditor(null)}
						onDone={(message) => {
							setEditor(null);
							setFailure(null);
							showToast(message, "success");
							void refresh();
						}}
					/>
				) : null}
			</Page>
		</DropArea>
	);
}
