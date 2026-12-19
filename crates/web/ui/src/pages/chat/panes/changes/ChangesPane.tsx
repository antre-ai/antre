// ── Changes pane: what the agent changed in this session ────
//
// One row per changed file; the selected file's diff below. A line number
// opens a comment box; pending comments go to the agent in one message.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { IconButton } from "../../../../components/ui/IconButton";
import { PathText } from "../../../../components/ui/PathText";
import { Segmented } from "../../../../components/ui/Segmented";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { Textarea } from "../../../../components/ui/Textarea";
import { confirmAction } from "../../../../confirm";
import type { PaneContext } from "../../../../contrib/panes";
import { onEvent } from "../../../../events";
import { t as translate, useTranslation } from "../../../../i18n";
import { WsEventName } from "../../../../types/ws-events";
import { showToast } from "../../../../ui";
import { dispatchChatMessage } from "../../chat-send";
import { ChangeMark } from "../ChangeMark";
import { DiffHunk } from "../DiffHunk";
import { FileRow } from "../FileRow";
import { recoverFocus } from "../focus";
import { changesMode } from "../git/api";
import { GitView, useRepository } from "../git/GitView";
import { LoadError } from "../LoadError";
import {
	addComment,
	type ChangedFile,
	clearComments,
	commentsFor,
	commentsMessage,
	type DiffLine,
	diffRequest,
	type FileDiff,
	fileDiff,
	followComments,
	followLine,
	type LineComment,
	type LinePlace,
	lineComments,
	listChanges,
	placeKey,
	placeOf,
	placesOf,
	removeComment,
} from "./api";

/** The button with the number of the line that holds `inside`, or above it for a form or a comment. */
function lineButton(inside: Element | null): HTMLElement | null {
	let row: Element | null | undefined = inside?.closest("tr");
	while (row && !row.hasAttribute("data-line")) row = row.previousElementSibling;
	return row?.querySelector("button") ?? null;
}

/** Another diff draws other rows: the focus stays on the line that had it. */
function useLineFocus(diff: FileDiff) {
	const view = useRef<HTMLDivElement>(null);
	const drawn = useRef(diff);
	const held = useRef<LinePlace | null>(null);
	// The rows of the last diff are still in the page while the next one is being drawn.
	if (drawn.current !== diff) {
		const { activeElement } = document;
		const key = view.current?.contains(activeElement) ? lineButton(activeElement)?.dataset.place : undefined;
		held.current = placesOf(drawn.current).find((place) => placeKey(place) === key) ?? null;
		drawn.current = diff;
	}
	useLayoutEffect(() => {
		const { current: place } = held;
		held.current = null;
		const active = document.activeElement as HTMLElement | null;
		if (!place || (active !== document.body && !active?.dataset.place)) return;
		const now = followLine(diff, place);
		const button = now && view.current?.querySelector<HTMLElement>(`[data-place="${placeKey(now)}"]`);
		(button ?? view.current)?.focus();
	}, [diff]);
	return view;
}

interface CommentFormProps {
	label: string;
	text: string;
	onText: (text: string) => void;
	onSave: () => void;
	onCancel: () => void;
}

function CommentForm({ label, text, onText, onSave, onCancel }: CommentFormProps) {
	const { t } = useTranslation("panes");
	const form = useRef<HTMLFormElement>(null);
	// Not `autofocus`: the browser follows it once per page.
	useLayoutEffect(() => form.current?.querySelector("textarea")?.focus(), []);
	const close = (act: () => void) => {
		lineButton(form.current)?.focus();
		act();
	};
	const save = () => {
		if (text.trim()) close(onSave);
	};
	return (
		<form
			ref={form}
			className="side-note side-note--draft"
			onSubmit={(event) => {
				event.preventDefault();
				save();
			}}
		>
			<Textarea
				aria-label={label}
				placeholder={t("commentPlaceholder")}
				value={text}
				rows={2}
				onInput={onText}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						// In the chat, Escape stops the reply, and twice goes back to a message.
						event.preventDefault();
						close(onCancel);
					}
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
				}}
			/>
			<div className="side-note__actions">
				<Button size="sm" variant="ghost" onClick={() => close(onCancel)}>
					{t("cancel")}
				</Button>
				<Button size="sm" variant="primary" type="submit" disabled={!text.trim()}>
					{t("addComment")}
				</Button>
			</div>
		</form>
	);
}

function whereOf({ side, line }: LinePlace): string {
	return translate(side === "old" ? "panes:deletedLineLabel" : "panes:lineLabel", { line });
}

interface DiffViewProps {
	sessionKey: string;
	file: ChangedFile;
	diff: FileDiff;
	/** Says when a comment is being written: nothing may move under it. */
	onWriting: (writing: boolean) => void;
}

function DiffView({ sessionKey, file, diff, onWriting }: DiffViewProps) {
	const { t } = useTranslation("panes");
	const [draft, setDraft] = useState<LinePlace | null>(null);
	const [text, setText] = useState("");
	const given = useRef<(LinePlace & { text: string }) | null>(null);
	const view = useLineFocus(diff);
	const comments = commentsFor(sessionKey).filter((comment) => comment.path === file.path);

	useEffect(() => followComments(sessionKey, file.path, diff), [diff]);
	useEffect(() => () => onWriting(false), []);

	const write = (place: LinePlace | null) => {
		setDraft(place);
		onWriting(place !== null);
	};
	const save = () => {
		if (!draft) return;
		addComment(sessionKey, { path: file.path, ...draft, text });
		write(null);
	};
	const cancel = () => {
		given.current = draft && { ...draft, text };
		write(null);
	};
	const startDraft = (line: DiffLine) => {
		const place = placeOf(line);
		const last = given.current;
		// What was given up comes back on its own line only. Another line picked while writing moves the comment there.
		if (!draft) setText(last && placeKey(last) === placeKey(place) && last.code === place.code ? last.text : "");
		given.current = null;
		write(place);
	};
	const commentLabel = (line: DiffLine) => {
		const place = placeOf(line);
		return t(place.side === "old" ? "commentDeletedLine" : "commentLine", { line: place.line });
	};

	const commentButton = (line: DiffLine) => (
		<button
			type="button"
			className="side-diff__comment"
			data-place={placeKey(placeOf(line))}
			aria-label={commentLabel(line)}
			title={commentLabel(line)}
			onClick={() => startDraft(line)}
		>
			{placeOf(line).line}
		</button>
	);

	const note = (comment: LineComment, context?: ComponentChildren) => (
		<div className="side-note">
			<div className="side-note__text">
				{context}
				<p>{comment.text}</p>
			</div>
			<IconButton
				icon="trash"
				tone="danger"
				label={t("removeComment")}
				onClick={(event) => {
					lineButton(event.currentTarget)?.focus();
					removeComment(sessionKey, comment.id);
					recoverFocus(() => view.current);
				}}
			/>
		</div>
	);

	const placed = new Map<string, LineComment[]>();
	const lost: LineComment[] = [];
	for (const comment of comments) {
		const place = followLine(diff, comment);
		if (place) placed.set(placeKey(place), [...(placed.get(placeKey(place)) ?? []), comment]);
		else lost.push(comment);
	}

	const notesOf = (line: DiffLine) => {
		const key = placeKey(placeOf(line));
		return [
			...(placed.get(key) ?? []).map((comment) => (
				<tr key={comment.id}>
					<td colSpan={3} className="side-diff__note">
						{note(comment)}
					</td>
				</tr>
			)),
			draft && placeKey(draft) === key ? (
				<tr key={`${key}-draft`}>
					<td colSpan={3} className="side-diff__note">
						<CommentForm label={commentLabel(line)} text={text} onText={setText} onSave={save} onCancel={cancel} />
					</td>
				</tr>
			) : null,
		];
	};

	return (
		<div ref={view} tabIndex={-1} className="side-diff" data-testid="changes-diff">
			{lost.map((comment) => (
				<div key={comment.id} className="side-diff__note">
					{note(
						comment,
						<>
							<p className="text-ink-muted">{t("commentLineGone", { where: whereOf(comment) })}</p>
							<p className="font-code text-ink-muted">{comment.code.trim()}</p>
						</>,
					)}
				</div>
			))}
			{diff.kind === "binary" ? <EmptyState compact title={t("binaryFile")} /> : null}
			{diff.kind === "tooLarge" ? <EmptyState compact title={t("largeFile")} /> : null}
			{diff.kind === "text"
				? diff.hunks.map((hunk) => (
						<DiffHunk
							key={`${hunk.oldStart}-${hunk.newStart}`}
							title={`@@ -${hunk.oldStart} +${hunk.newStart} @@`}
							lines={hunk.lines}
							lineNumber={commentButton}
							onTapLine={startDraft}
							below={notesOf}
						/>
					))
				: null}
		</div>
	);
}

/** The files the agent changed, read again when it ends a turn. */
function useSessionChanges(sessionKey: string, visible: boolean) {
	const [files, setFiles] = useState<ChangedFile[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	/** Counts the reads, for an open diff to follow them. */
	const [version, setVersion] = useState(0);

	const refresh = () =>
		listChanges(sessionKey)
			.then((list) => {
				setFiles(list);
				setVersion((count) => count + 1);
				setError(null);
			})
			.catch((reason: Error) => setError(reason.message));

	useEffect(() => {
		if (visible) void refresh();
	}, [sessionKey, visible]);

	useEffect(
		() =>
			onEvent(WsEventName.Chat, (payload) => {
				if (payload.sessionKey === sessionKey && payload.state === "final") void refresh();
			}),
		[sessionKey],
	);

	return { files, error, version, refresh };
}

interface FileChangesProps {
	sessionKey: string;
	file: ChangedFile;
	/** Changes when the file may have changed, to read its diff again. */
	version: number;
	/** A comment is being written on the diff. */
	writing: boolean;
	onWriting: (writing: boolean) => void;
}

function FileChanges({ sessionKey, file, version, writing, onWriting }: FileChangesProps) {
	const [latest, setLatest] = useState<FileDiff | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let cancelled = false;
		fileDiff(sessionKey, file.absolutePath)
			.then((result) => {
				if (cancelled) return;
				setLatest(result);
				setError(null);
			})
			.catch((reason: Error) => {
				if (!cancelled) setError(reason.message);
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey, file.absolutePath, version, attempt]);

	// The comment being written keeps the lines it is about: what was read meanwhile shows once it is done.
	const shown = useRef<FileDiff | null>(null);
	if (!(writing && shown.current)) shown.current = latest;
	const diff = shown.current;

	// The last diff stays under an error.
	return (
		<>
			{error ? <LoadError message={error} onRetry={() => setAttempt(attempt + 1)} /> : null}
			{diff ? <DiffView sessionKey={sessionKey} file={file} diff={diff} onWriting={onWriting} /> : null}
			{diff || error ? null : <Loading className="p-3" />}
		</>
	);
}

interface SessionChangesProps {
	sessionKey: string;
	changes: ReturnType<typeof useSessionChanges>;
}

function SessionChanges({ sessionKey, changes }: SessionChangesProps) {
	const { t } = useTranslation("panes");
	const { files, error, version, refresh } = changes;
	const [selected, setSelected] = useState<string | null>(null);
	const [sending, setSending] = useState(false);
	const [writing, setWriting] = useState(false);
	const body = useRef<HTMLDivElement>(null);
	const pending = (lineComments.value[sessionKey] ?? []).length;

	const request = diffRequest.value;
	useEffect(() => {
		if (request && request.sessionKey === sessionKey) setSelected(request.absolutePath);
	}, [request, sessionKey]);

	const send = async () => {
		const comments = commentsFor(sessionKey);
		if (comments.length === 0) return;
		setSending(true);
		const text = commentsMessage(comments, t("commentsIntro"), whereOf);
		const response = await dispatchChatMessage({ sessionKey, text });
		setSending(false);
		if (!response.ok) {
			showToast(response.error?.message ?? t("sendFailed"), "error");
			return;
		}
		clearComments(sessionKey);
		recoverFocus(() => body.current);
	};

	const discard = async () => {
		const yes = await confirmAction({
			title: t("discardComments", { count: pending }),
			text: t("discardCommentsText"),
			confirmLabel: t("discard"),
			tone: "danger",
		});
		if (!yes) return;
		clearComments(sessionKey);
		recoverFocus(() => body.current);
	};

	// The agent may put a file back as it was while a comment is written on it.
	const commented = useRef<ChangedFile | null>(null);
	const selectedFile =
		files?.find((file) => file.absolutePath === selected) ?? (writing ? commented.current : null) ?? null;
	commented.current = selectedFile;
	const hasFiles = Boolean(files?.length || selectedFile);
	const follow = (isWriting: boolean) => {
		setWriting(isWriting);
		if (!isWriting) recoverFocus(() => body.current);
	};

	return (
		<>
			{error ? <LoadError message={error} onRetry={() => void refresh()} /> : null}
			{files || error ? null : <Loading block />}
			{files && !hasFiles ? <EmptyState icon="diff" title={t("noChanges")} /> : null}
			{files && hasFiles ? (
				<>
					<ul className="side-changes side-changes--above" aria-label={t("changedFilesList")}>
						{files.map((file) => (
							<li key={file.absolutePath}>
								<FileRow
									selected={selected === file.absolutePath}
									aria-pressed={selected === file.absolutePath}
									onClick={() => setSelected(file.absolutePath)}
								>
									<ChangeMark change={file.status} />
									<PathText path={file.path} />
									{file.binary ? null : (
										<span className="side-changes__counts">
											<span className="text-state-ok">+{file.additions}</span>{" "}
											<span className="text-state-error">−{file.deletions}</span>
										</span>
									)}
								</FileRow>
							</li>
						))}
					</ul>
					<div ref={body} tabIndex={-1} className="side-pane__body">
						{selectedFile ? (
							<FileChanges
								key={selectedFile.absolutePath}
								sessionKey={sessionKey}
								file={selectedFile}
								version={version}
								writing={writing}
								onWriting={follow}
							/>
						) : (
							<EmptyState title={t("pickChange")}>{t("pickChangeHint")}</EmptyState>
						)}
					</div>
				</>
			) : null}
			{pending > 0 ? (
				<div className="side-pane__footer">
					<span className="mr-auto">{t("pendingComments", { count: pending })}</span>
					<Button size="sm" variant="ghost" onClick={() => void discard()}>
						{t("discard")}
					</Button>
					<Button size="sm" variant="primary" busy={sending} onClick={() => void send()}>
						{t("sendComments", { count: pending })}
					</Button>
				</div>
			) : null}
		</>
	);
}

/** Agent edits from the session checkpoints, or the repository's git state. */
export function ChangesPane({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("git");
	const mode = changesMode.value[sessionKey] ?? "session";
	const setMode = (next: "session" | "git") => {
		changesMode.value = { ...changesMode.value, [sessionKey]: next };
	};
	const request = diffRequest.value;
	useEffect(() => {
		if (request && request.sessionKey === sessionKey) setMode("session");
	}, [request, sessionKey]);

	const changes = useSessionChanges(sessionKey, visible && mode === "session");
	const repository = useRepository(sessionKey, visible && mode === "git");
	const [busy, setBusy] = useState(false);
	const refresh = async () => {
		setBusy(true);
		await (mode === "git" ? repository.refresh(true) : changes.refresh());
		setBusy(false);
	};
	const count = mode === "session" ? (changes.files?.length ?? 0) : 0;

	return (
		<div className="side-pane">
			<div className="side-pane__bar">
				<Segmented
					size="sm"
					label={t("view")}
					value={mode}
					onChange={setMode}
					options={[
						{ value: "session", label: t("viewSession") },
						{ value: "git", label: t("viewGit") },
					]}
				/>
				{count > 0 ? (
					<span className="side-pane__title" title={t("panes:changedFiles", { count })}>
						{t("panes:changedFiles", { count })}
					</span>
				) : null}
				<IconButton
					className="ml-auto"
					icon="refresh"
					label={t("refresh")}
					busy={busy}
					onClick={() => void refresh()}
				/>
			</div>
			{mode === "git" ? (
				<GitView sessionKey={sessionKey} repository={repository} />
			) : (
				<SessionChanges sessionKey={sessionKey} changes={changes} />
			)}
		</div>
	);
}
