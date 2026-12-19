import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { FormMessage } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { createDirectory, type FileEntry, isConflict, listEntries, moveEntry } from "./api";
import { FilePathNav } from "./FilePathNav";
import { joinPath, parentPath, validName } from "./paths";

/** What the dialog is open for. */
export type EditorTask = { kind: "new-folder" } | { kind: "rename" | "move"; entry: FileEntry };

interface EditorTexts {
	title: string;
	label: string;
	submit: string;
	done: string;
}

function editorTexts(task: EditorTask, value: string): EditorTexts {
	if (task.kind === "new-folder") {
		return {
			title: t("settings:files.newFolder"),
			label: t("settings:files.folderName"),
			submit: t("settings:files.create"),
			done: t("settings:files.folderCreated", { name: value.trim() }),
		};
	}
	const { name } = task.entry;
	if (task.kind === "rename") {
		return {
			title: t("settings:files.renameTitle", { name }),
			label: t("settings:files.newName"),
			submit: t("common:actions.rename"),
			done: t("settings:files.renamed", { name }),
		};
	}
	return {
		title: t("settings:files.moveTitle", { name }),
		label: t("settings:files.destination"),
		submit: t("settings:files.move"),
		done: t("settings:files.moved", { name }),
	};
}

/** Why an entry cannot go to a folder, before one asks the server. */
function moveBlocked(entry: FileEntry, folder: string): string | undefined {
	if (folder === parentPath(entry.path)) return t("settings:files.alreadyThere");
	if (entry.kind === "directory" && `${folder}/`.startsWith(`${entry.path}/`)) return t("settings:files.insideItself");
	return undefined;
}

interface FileEditorDialogProps {
	task: EditorTask;
	/** The folder on screen. */
	folder: string;
	/** Fails with the refusal when what has this path cannot be replaced. */
	askReplace: (path: string, refusal: unknown) => Promise<boolean>;
	onClose: () => void;
	onDone: (message: string) => void;
}

/** Names a new folder, renames an entry or moves it. A refusal is written in the dialog, which stays open. */
export function FileEditorDialog({ task, folder, askReplace, onClose, onDone }: FileEditorDialogProps): VNode {
	const [value, setValue] = useState(task.kind === "rename" ? task.entry.name : task.kind === "move" ? folder : "");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const { title, label, submit, done } = editorTexts(task, value);
	const blocked = task.kind === "move" ? moveBlocked(task.entry, joinPath("", value)) : undefined;

	function change(next: string): void {
		setValue(next);
		setError(null);
	}

	/** False when the entry stays where it is, because one would not replace what is there. */
	async function move(entry: FileEntry, destination: string): Promise<boolean> {
		try {
			await moveEntry(entry.path, destination);
		} catch (refusal) {
			if (!(isConflict(refusal) && entry.kind === "file")) throw refusal;
			if (!(await askReplace(destination, refusal))) return false;
			await moveEntry(entry.path, destination, true);
		}
		return true;
	}

	async function send(): Promise<boolean> {
		if (task.kind === "new-folder") {
			await createDirectory(joinPath(folder, value.trim()));
			return true;
		}
		const { entry } = task;
		if (task.kind === "move") return move(entry, joinPath(value, entry.name));
		return move(entry, joinPath(parentPath(entry.path), value.trim()));
	}

	async function onSubmit(): Promise<void> {
		if (busy || blocked) return;
		if (task.kind !== "move" && !validName(value)) {
			setError(t("settings:files.invalidName"));
			return;
		}
		if (task.kind === "rename" && value.trim() === task.entry.name) {
			onClose();
			return;
		}
		setError(null);
		setBusy(true);
		try {
			if (await send()) onDone(done);
		} catch (refusal) {
			setError(reasonOf(refusal));
		}
		setBusy(false);
	}

	return (
		<Dialog
			open
			title={title}
			onClose={onClose}
			onSubmit={() => void onSubmit()}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={busy} disabledReason={blocked}>
						{submit}
					</Button>
				</>
			}
		>
			<div className="flex min-w-0 flex-col gap-4">
				<TextField
					id="files-editor-input"
					data-autofocus
					label={label}
					autoComplete="off"
					value={value}
					onInput={change}
					error={error}
					hint={blocked}
					placeholder={task.kind === "move" ? t("settings:files.topLevel") : undefined}
				/>
				{task.kind === "move" ? <FolderBrowser entry={task.entry} start={folder} onOpen={change} /> : null}
			</div>
		</Dialog>
	);
}

interface FolderBrowserProps {
	/** Not shown: a folder cannot go into itself. */
	entry: FileEntry;
	start: string;
	/** The opened folder is the destination. */
	onOpen: (path: string) => void;
}

function FolderBrowser({ entry: moved, start, onOpen }: FolderBrowserProps): VNode {
	const [path, setPath] = useState(start);
	const [folders, setFolders] = useState<FileEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		listEntries(path, controller.signal)
			.then((response) => {
				setFolders(response.entries.filter((entry) => entry.kind === "directory" && entry.path !== moved.path));
				setLoading(false);
			})
			.catch((refusal: unknown) => {
				if (refusal instanceof Error && refusal.name === "AbortError") return;
				setFolders([]);
				setLoading(false);
				setError(reasonOf(refusal));
			});
		return () => controller.abort();
	}, [path]);

	function open(next: string): void {
		setPath(next);
		onOpen(next);
	}

	return (
		<div className="flex flex-col gap-3">
			<FilePathNav label={t("settings:files.browseDestinations")} path={path} onOpen={open} />
			{loading ? <Loading label={t("settings:files.loadingFolders")} /> : null}
			{error ? <FormMessage error={error} /> : null}
			{loading || error ? null : folders.length > 0 ? (
				<div className="max-h-48 w-full overflow-y-auto">
					<List label={t("settings:files.folders")}>
						{folders.map((folder) => (
							<ListRow
								key={folder.path}
								leading="folder"
								title={folder.name}
								onSelect={() => open(joinPath(path, folder.name))}
							/>
						))}
					</List>
				</div>
			) : (
				<EmptyState compact title={t("settings:files.noSubfolders")} />
			)}
		</div>
	);
}
