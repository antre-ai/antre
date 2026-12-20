// ── Files pane: the session workspace tree and a file viewer ─

import { useEffect, useRef, useState } from "preact/hooks";
import { classNames } from "../../../../components/ui/class-names";
import { RetryNotice } from "../../../../components/ui/Failures";
import { Icon } from "../../../../components/ui/Icon";
import { IconButton } from "../../../../components/ui/IconButton";
import { focusNext } from "../../../../components/ui/kept-focus";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { PathText } from "../../../../components/ui/PathText";
import { EmptyState, Loading } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { onEvent } from "../../../../events";
import { useTranslation } from "../../../../i18n";
import { isModelPath } from "../../../../model-viewer/formats";
import { reasonOf } from "../../../../refusal";
import { WsEventName } from "../../../../types/ws-events";
import { copyToClipboard, showToast } from "../../../../ui";
import { ChangeMark } from "../ChangeMark";
import { type ChangedFile, diffRequest, listChanges } from "../changes/api";
import { insertIntoComposer } from "../composer";
import { FileRow } from "../FileRow";
import { PickProject } from "../PickProject";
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
	const [refreshing, setRefreshing] = useState(false);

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
			setLoad({ kind: "error", message: reasonOf(error) });
			return null;
		}
	};

	const open = () => {
		setTree({ root: null, children: {}, expanded: new Set() });
		setLoad({ kind: "loading" });
		void loadDirectory("").then((entries) => {
			if (entries) setLoad({ kind: "ready" });
		});
	};

	useEffect(() => {
		setSelected(null);
		setDocument(null);
		open();
	}, [sessionKey]);

	const rootRef = useRef<string | null>(null);
	rootRef.current = tree.root;
	const lastFollow = useRef(0);
	/** The session may have been given another project. */
	const followProject = async () => {
		lastFollow.current += 1;
		const turn = lastFollow.current;
		const { root, entries } = await listDirectory(sessionKey, "");
		if (turn !== lastFollow.current || (root !== null && root === rootRef.current)) return;
		setLoad({ kind: "ready" });
		setTree({ root, children: { "": entries }, expanded: new Set() });
		setSelected(null);
	};

	const readChanges = () =>
		listChanges(sessionKey)
			.then(setChanges)
			.catch(() => setChanges([]));

	const treeRef = useRef(tree);
	treeRef.current = tree;
	/** Reads the open folders again. One that is gone closes by itself; the root says why it cannot be read. */
	const refresh = async () => {
		const { root, children, expanded } = treeRef.current;
		if (root === null) return;
		const folders = Object.keys(children).filter((path) => path !== "" && expanded.has(path));
		const [top, ...others] = await Promise.all([
			listDirectory(sessionKey, ""),
			...folders.map((path) => listDirectory(sessionKey, path).catch(() => null)),
			readChanges(),
		]);
		if (rootRef.current !== root || top.root !== root) return;
		const read: TreeState["children"] = { "": top.entries };
		folders.forEach((path, index) => {
			const folder = others[index];
			if (folder) read[path] = folder.entries;
		});
		setTree((current) => ({
			root,
			children: read,
			expanded: new Set([...current.expanded].filter((path) => path in read || !(path in children))),
		}));
	};
	const refreshNow = async () => {
		setRefreshing(true);
		try {
			await refresh();
		} catch (error) {
			showToast(reasonOf(error), "error");
		} finally {
			setRefreshing(false);
		}
	};

	useEffect(() => {
		if (!visible) return;
		return onEvent(WsEventName.Chat, (payload) => {
			if (payload.sessionKey === sessionKey && payload.state === "final") void refresh().catch(() => undefined);
		});
	}, [sessionKey, visible]);

	useEffect(() => {
		if (!visible) return;
		if (load.kind === "ready")
			void followProject()
				.then(refresh)
				.catch(() => undefined);
		void readChanges();
		return onEvent(WsEventName.Session, (payload) => {
			if (payload.kind === "patched" && payload.sessionKey === sessionKey) void followProject().catch(() => undefined);
		});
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

	const closeFile = () => {
		const places = selected ? [selected, ...parents(selected).reverse()] : [];
		select(null);
		// The row of the file takes the focus, or the folder that hides it.
		focusNext(...places.map((path) => `.side-files [data-path="${CSS.escape(path)}"]`), ".side-files .side-file");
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
		// The menu gives the focus back to the row, which is hidden by now.
		focusNext(".side-dock .side-tabs [aria-selected='true']");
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
					icon: "chat",
					onSelect: () => insertIntoComposer(`@${entry.path}`),
				},
				{
					id: "copy-path",
					label: t("copyPath"),
					icon: "copy",
					onSelect: () => void copyToClipboard(absolute, t("copied"), t("copyFailed")),
				},
				...(change
					? [{ id: "diff", label: t("openDiff"), icon: "diff" as const, onSelect: () => openDiff(change) }]
					: []),
			],
		};
	};

	const renderEntries = (path: string, depth: number) =>
		(tree.children[path] ?? []).map((entry) => {
			const isDirectory = entry.kind === "directory";
			const isOpen = tree.expanded.has(entry.path);
			const change = isDirectory ? undefined : changeFor(entry.path);
			const menu = () => entryMenu(entry);
			return (
				<li key={entry.path}>
					<FileRow
						selected={selected === entry.path}
						aria-expanded={isDirectory ? isOpen : undefined}
						aria-current={selected === entry.path ? "true" : undefined}
						title={entry.name}
						data-path={entry.path}
						style={{ "--depth": depth }}
						onClick={() => (isDirectory ? toggle(entry) : select(entry.path))}
						{...contextMenuTrigger(menu)}
						quiet
						actions={<MenuButton getMenu={menu} label={t("fileActions", { name: entry.name })} />}
					>
						<Icon name={isDirectory ? (isOpen ? "chevron-down" : "chevron-right") : "file"} size="sm" />
						<span className="truncate">{entry.name}</span>
						{change ? <ChangeMark change={change.status} /> : null}
					</FileRow>
					{isDirectory && isOpen ? <ul>{renderEntries(entry.path, depth + 1)}</ul> : null}
				</li>
			);
		});

	const documentViewer = document ? (
		<FileViewer
			key={document.nonce}
			source={{ kind: "url", url: document.url, name: document.name, mimeType: document.mimeType }}
			language={languageFor(document.name)}
			onClose={closeFile}
		/>
	) : null;

	if (load.kind === "ready" && tree.root === null) {
		return (
			<div className="side-pane">
				{documentViewer ? (
					<div className="side-files has-file">{documentViewer}</div>
				) : (
					<EmptyState icon="folder" title={t("noWorkspace")} action={<PickProject />}>
						{t("noWorkspaceHint")}
					</EmptyState>
				)}
			</div>
		);
	}

	const selectedChange = selected ? changeFor(selected) : undefined;

	return (
		<div className="side-pane">
			{tree.root ? (
				<div className="side-pane__path">
					<PathText path={tree.root} />
					<IconButton
						className="ml-auto"
						icon="refresh"
						label={t("refresh")}
						busy={refreshing}
						onClick={() => void refreshNow()}
					/>
				</div>
			) : null}
			{load.kind === "loading" ? <Loading block /> : null}
			{load.kind === "error" ? (
				<RetryNotice compact className="side-pane__notice" onRetry={open}>
					{load.message}
				</RetryNotice>
			) : null}
			<div className={classNames("side-files", (selected || document) && "has-file")}>
				<ul className="side-tree" aria-label={t("filesTree")}>
					{renderEntries("", 0)}
				</ul>
				{selected ? (
					<FileViewer
						key={selected}
						source={{ kind: "workspace", sessionKey, path: selected }}
						language={languageFor(selected)}
						onClose={closeFile}
						onOpenDiff={selectedChange ? () => openDiff(selectedChange) : undefined}
						model={isModelPath(selected)}
					/>
				) : null}
				{documentViewer}
			</div>
		</div>
	);
}
