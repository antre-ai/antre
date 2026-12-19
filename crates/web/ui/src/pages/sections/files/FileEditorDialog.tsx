import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { FormMessage } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { type FileEntry, listEntries } from "./api";
import { FilePathNav } from "./FilePathNav";
import { joinPath } from "./paths";

interface MoveState {
	kind: "move";
	entry: FileEntry;
	destination: string;
	browsePath: string;
}

export type EditorState =
	| { kind: "new-folder"; value: string }
	| { kind: "rename"; entry: FileEntry; value: string }
	| MoveState;

interface FileEditorDialogProps {
	state: EditorState;
	onChange: (state: EditorState) => void;
	onClose: () => void;
	onSubmit: () => void;
}

interface EditorTexts {
	title: string;
	label: string;
	submit: string;
}

function editorTexts(state: EditorState): EditorTexts {
	switch (state.kind) {
		case "new-folder":
			return {
				title: t("settings:files.newFolder"),
				label: t("settings:files.folderName"),
				submit: t("settings:files.create"),
			};
		case "rename":
			return {
				title: t("settings:files.renameTitle", { name: state.entry.name }),
				label: t("settings:files.newName"),
				submit: t("common:actions.rename"),
			};
		case "move":
			return {
				title: t("settings:files.moveTitle", { name: state.entry.name }),
				label: t("settings:files.destination"),
				submit: t("settings:files.move"),
			};
	}
}

/** Names a new folder, renames an entry or moves it. */
export function FileEditorDialog({ state, onChange, onClose, onSubmit }: FileEditorDialogProps): VNode {
	const { title, label, submit } = editorTexts(state);
	return (
		<Dialog
			open
			title={title}
			onClose={onClose}
			onSubmit={onSubmit}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary">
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
					value={state.kind === "move" ? state.destination : state.value}
					onInput={(text) =>
						onChange(state.kind === "move" ? { ...state, destination: text } : { ...state, value: text })
					}
				/>
				{state.kind === "move" ? <FolderBrowser state={state} onChange={onChange} /> : null}
			</div>
		</Dialog>
	);
}

function FolderBrowser({ state, onChange }: { state: MoveState; onChange: (state: MoveState) => void }): VNode {
	const { browsePath } = state;
	const [folders, setFolders] = useState<FileEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		setLoading(true);
		setError(null);
		listEntries(browsePath, controller.signal)
			.then((response) => {
				setFolders(response.entries.filter((entry) => entry.kind === "directory"));
				setLoading(false);
			})
			.catch((requestError: unknown) => {
				if (requestError instanceof Error && requestError.name === "AbortError") return;
				setFolders([]);
				setLoading(false);
				setError(
					requestError instanceof Error && requestError.message
						? requestError.message
						: t("settings:files.browseFailed"),
				);
			});
		return () => controller.abort();
	}, [browsePath]);

	return (
		<div className="flex flex-col items-start gap-3">
			<FilePathNav
				label={t("settings:files.browseDestinations")}
				path={browsePath}
				onOpen={(path) => onChange({ ...state, browsePath: path })}
			/>
			<Button size="sm" onClick={() => onChange({ ...state, destination: browsePath })}>
				{t("settings:files.useFolder")}
			</Button>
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
								onSelect={() => onChange({ ...state, browsePath: joinPath(browsePath, folder.name) })}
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
