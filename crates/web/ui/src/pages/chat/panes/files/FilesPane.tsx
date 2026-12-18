// ── Files pane: the session workspace tree and a file viewer ─

import { useEffect, useState } from "preact/hooks";
import { contextMenuTrigger, type MenuSpec } from "../../../../components/ContextMenu";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { isModelPath } from "../../../../model-viewer/formats";
import { copyToClipboard, showToast } from "../../../../ui";
import { type ChangedFile, diffRequest, listChanges } from "../changes/api";
import { insertIntoComposer } from "../composer";
import { openPane } from "../store";
import { languageFor, listDirectory, relativeTo, revealRequest, type WorkspaceEntry } from "./api";
import { FileViewer } from "./FileViewer";
import { type DocumentRequest, documentRequest } from "./preview";

interface TreeState {
	root: string | null;
	children: Record<string, WorkspaceEntry[]>;
	expanded: Set<string>;
}

type Load = { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string };

const CHANGES_PANE = "core/pane.changes";

function parents(path: string): string[] {
	const parts = path.split("/");
	return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

export function FilesPane({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [tree, setTree] = useState<TreeState>({ root: null, children: {}, expanded: new Set() });
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [selected, setSelected] = useState<string | null>(null);
	const [document, setDocument] = useState<DocumentRequest | null>(null);
	const [changes, setChanges] = useState<ChangedFile[]>([]);

	const loadDirectory = async (path: string): Promise<WorkspaceEntry[] | null> => {
		try {
			const result = await listDirectory(sessionKey, path);
			setTree((current) => ({
				...current,
				root: result.root,
				children: { ...current.children, [path]: result.entries },
			}));
			return result.entries;
		} catch (error) {
			setLoad({ kind: "error", message: (error as Error).message });
			return null;
		}
	};

	useEffect(() => {
		setTree({ root: null, children: {}, expanded: new Set() });
		setSelected(null);
		setDocument(null);
		setLoad({ kind: "loading" });
		void loadDirectory("").then((entries) => {
			if (entries) setLoad({ kind: "ready" });
		});
	}, [sessionKey]);

	useEffect(() => {
		if (!visible) return;
		// A project bound after the pane opened shows up when the pane comes back.
		if (tree.root === null && load.kind === "ready") void loadDirectory("");
		listChanges(sessionKey)
			.then(setChanges)
			.catch(() => setChanges([]));
	}, [sessionKey, visible]);

	useEffect(() => {
		const request = documentRequest.value;
		if (!request || request.sessionKey !== sessionKey) return;
		setSelected(null);
		setDocument(request);
	}, [documentRequest.value, sessionKey]);

	const select = (path: string | null) => {
		setDocument(null);
		setSelected(path);
	};

	useEffect(() => {
		const request = revealRequest.value;
		if (!request || request.sessionKey !== sessionKey || !tree.root) return;
		const path = request.path.startsWith("/") ? relativeTo(tree.root, request.path) : request.path;
		if (!path) {
			showToast(t("outsideWorkspace"), "info");
			return;
		}
		const folders = parents(path);
		void Promise.all(folders.map((folder) => (tree.children[folder] ? null : loadDirectory(folder)))).then(() => {
			setTree((current) => ({ ...current, expanded: new Set([...current.expanded, ...folders]) }));
			select(path);
		});
	}, [revealRequest.value, sessionKey, tree.root]);

	const toggle = (entry: WorkspaceEntry) => {
		const expanded = new Set(tree.expanded);
		if (expanded.has(entry.path)) expanded.delete(entry.path);
		else {
			expanded.add(entry.path);
			if (!tree.children[entry.path]) void loadDirectory(entry.path);
		}
		setTree({ ...tree, expanded });
	};

	const changeFor = (path: string): ChangedFile | undefined =>
		changes.find((change) => change.path === path || change.absolutePath === `${tree.root}/${path}`);

	const openDiff = (change: ChangedFile) => {
		diffRequest.value = { sessionKey, absolutePath: change.absolutePath, nonce: Date.now() };
		openPane(CHANGES_PANE);
	};

	const entryMenu = (entry: WorkspaceEntry): MenuSpec => {
		const absolute = tree.root ? `${tree.root}/${entry.path}` : entry.path;
		const change = changeFor(entry.path);
		return {
			label: entry.name,
			items: [
				{
					id: "mention",
					label: t("mentionInChat"),
					icon: "icon-chat",
					onSelect: () => insertIntoComposer(`@${entry.path}`),
				},
				{
					id: "copy-path",
					label: t("copyPath"),
					icon: "icon-copy",
					onSelect: () => void copyToClipboard(absolute, t("copied"), t("copyFailed")),
				},
				...(change ? [{ id: "diff", label: t("openDiff"), icon: "icon-code", onSelect: () => openDiff(change) }] : []),
			],
		};
	};

	const renderEntries = (path: string, depth: number) =>
		(tree.children[path] ?? []).map((entry) => {
			const isDirectory = entry.kind === "directory";
			const isOpen = tree.expanded.has(entry.path);
			const change = isDirectory ? undefined : changeFor(entry.path);
			return (
				<li key={entry.path}>
					<button
						type="button"
						className={`side-tree__row ${selected === entry.path ? "is-selected" : ""}`}
						aria-expanded={isDirectory ? isOpen : undefined}
						aria-current={selected === entry.path ? "true" : undefined}
						style={{ paddingLeft: `${8 + depth * 14}px` }}
						onClick={() => (isDirectory ? toggle(entry) : select(entry.path))}
						{...contextMenuTrigger(() => entryMenu(entry))}
					>
						<span
							className={`an-i an-i--sm ${isDirectory ? (isOpen ? "an-i-chevron-down" : "an-i-chevron-right") : "an-i-file"}`}
							aria-hidden="true"
						/>
						<span className="truncate">{entry.name}</span>
						{change ? (
							<span
								className={`side-change-dot side-change-dot--${change.status}`}
								title={t(`status_${change.status}`)}
							/>
						) : null}
					</button>
					{isDirectory && isOpen ? <ul className="side-tree__group">{renderEntries(entry.path, depth + 1)}</ul> : null}
				</li>
			);
		});

	const documentViewer = document ? (
		<FileViewer
			key={document.nonce}
			source={{ kind: "url", url: document.url, name: document.name, mimeType: document.mimeType }}
			language={languageFor(document.name)}
			onClose={() => setDocument(null)}
		/>
	) : null;

	if (load.kind === "ready" && tree.root === null) {
		return (
			<div className="side-pane side-pane--files">
				<p className="side-pane__notice">{t("noWorkspace")}</p>
				{documentViewer ? <div className="side-files has-file">{documentViewer}</div> : null}
			</div>
		);
	}

	const selectedChange = selected ? changeFor(selected) : undefined;

	return (
		<div className="side-pane side-pane--files">
			{tree.root ? (
				<div className="side-pane__path" title={tree.root}>
					{tree.root}
				</div>
			) : null}
			{load.kind === "error" ? (
				<p className="side-pane__notice" role="alert">
					{load.message}
				</p>
			) : null}
			<div className={`side-files ${selected || document ? "has-file" : ""}`}>
				<ul className="side-tree" aria-label={t("filesTree")}>
					{renderEntries("", 0)}
				</ul>
				{selected ? (
					<FileViewer
						key={selected}
						source={{ kind: "workspace", sessionKey, path: selected }}
						language={languageFor(selected)}
						onClose={() => setSelected(null)}
						onOpenDiff={selectedChange ? () => openDiff(selectedChange) : undefined}
						model={isModelPath(selected)}
					/>
				) : null}
				{documentViewer}
			</div>
		</div>
	);
}
