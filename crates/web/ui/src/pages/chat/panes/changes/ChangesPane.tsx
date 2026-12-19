// ── Changes pane: what the agent changed in this session ────
//
// One row per changed file; the selected file's diff below. A line number
// opens a comment box; pending comments go to the agent in one message.

import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { IconButton } from "../../../../components/ui/IconButton";
import { Notice } from "../../../../components/ui/Notice";
import { PathText } from "../../../../components/ui/PathText";
import { Segmented } from "../../../../components/ui/Segmented";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { Textarea } from "../../../../components/ui/Textarea";
import type { PaneContext } from "../../../../contrib/panes";
import { onEvent } from "../../../../events";
import { useTranslation } from "../../../../i18n";
import { WsEventName } from "../../../../types/ws-events";
import { showToast } from "../../../../ui";
import { dispatchChatMessage } from "../../chat-send";
import { DiffHunk } from "../DiffHunk";
import { FileRow } from "../FileRow";
import { changesMode } from "../git/api";
import { GitView } from "../git/GitView";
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
	lineComments,
	listChanges,
	removeComment,
} from "./api";
import { ChangeDot } from "./ChangeDot";

interface Draft {
	key: string;
	line: number;
	side: "new" | "old";
	code: string;
}

function lineKey(line: DiffLine): string {
	return line.newLine === null ? `o${line.oldLine}` : `n${line.newLine}`;
}

function sideOf(line: DiffLine): "new" | "old" {
	return line.newLine === null ? "old" : "new";
}

function numberOf(line: DiffLine): number {
	return line.newLine ?? line.oldLine ?? 0;
}

/** Under a line, its form or its comment goes away: the number of the line takes the focus. */
function focusLine(inNote: HTMLElement): void {
	let row = inNote.closest("tr")?.previousElementSibling;
	while (row && !row.hasAttribute("data-line")) row = row.previousElementSibling;
	row?.querySelector("button")?.focus();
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
	useEffect(() => form.current?.querySelector("textarea")?.focus(), []);
	const close = (act: () => void) => {
		if (form.current) focusLine(form.current);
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
					if (event.key === "Escape") close(onCancel);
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

function DiffView({ sessionKey, file, diff }: { sessionKey: string; file: ChangedFile; diff: FileDiff }) {
	const { t } = useTranslation("panes");
	const [draft, setDraft] = useState<Draft | null>(null);
	const [text, setText] = useState("");
	const comments = commentsFor(sessionKey).filter((comment) => comment.path === file.path);

	if (diff.kind === "binary") return <EmptyState compact title={t("binaryFile")} />;
	if (diff.kind === "tooLarge") return <EmptyState compact title={t("largeFile")} />;

	const save = () => {
		if (!draft) return;
		addComment(sessionKey, { path: file.path, line: draft.line, side: draft.side, code: draft.code, text });
		setDraft(null);
		setText("");
	};
	const cancel = () => setDraft(null);
	const commentLabel = (line: DiffLine) =>
		t(sideOf(line) === "old" ? "commentDeletedLine" : "commentLine", { line: numberOf(line) });

	const commentButton = (line: DiffLine) => (
		<button
			type="button"
			className="side-diff__comment"
			aria-label={commentLabel(line)}
			title={commentLabel(line)}
			onClick={() => setDraft({ key: lineKey(line), line: numberOf(line), side: sideOf(line), code: line.text })}
		>
			{numberOf(line)}
		</button>
	);

	const notesOf = (line: DiffLine) => {
		const key = lineKey(line);
		const notes = comments.filter((comment) => comment.line === numberOf(line) && comment.side === sideOf(line));
		return [
			...notes.map((comment) => (
				<tr key={comment.id}>
					<td colSpan={3} className="side-diff__note">
						<div className="side-note">
							<span className="side-note__text">{comment.text}</span>
							<IconButton
								icon="trash"
								tone="danger"
								label={t("removeComment")}
								onClick={(event) => {
									focusLine(event.currentTarget);
									removeComment(sessionKey, comment.id);
								}}
							/>
						</div>
					</td>
				</tr>
			)),
			draft?.key === key ? (
				<tr key={`${key}-draft`}>
					<td colSpan={3} className="side-diff__note">
						<CommentForm label={commentLabel(line)} text={text} onText={setText} onSave={save} onCancel={cancel} />
					</td>
				</tr>
			) : null,
		];
	};

	return (
		<div className="side-diff" data-testid="changes-diff">
			{diff.hunks.map((hunk) => (
				<DiffHunk
					key={`${hunk.oldStart}-${hunk.newStart}`}
					title={`@@ -${hunk.oldStart} +${hunk.newStart} @@`}
					lines={hunk.lines}
					lineNumber={commentButton}
					below={notesOf}
				/>
			))}
		</div>
	);
}

function SessionChanges({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [files, setFiles] = useState<ChangedFile[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [diff, setDiff] = useState<FileDiff | null>(null);
	const [sending, setSending] = useState(false);
	const pending = (lineComments.value[sessionKey] ?? []).length;

	const refresh = () => {
		listChanges(sessionKey)
			.then((list) => {
				setFiles(list);
				setError(null);
			})
			.catch((reason: Error) => setError(reason.message));
	};

	useEffect(() => {
		if (visible) refresh();
	}, [sessionKey, visible]);

	useEffect(
		() =>
			onEvent(WsEventName.Chat, (payload) => {
				if (payload.sessionKey === sessionKey && payload.state === "final") refresh();
			}),
		[sessionKey],
	);

	const request = diffRequest.value;
	useEffect(() => {
		if (request && request.sessionKey === sessionKey) setSelected(request.absolutePath);
	}, [request, sessionKey]);

	useEffect(() => {
		setDiff(null);
		if (!selected) return;
		let cancelled = false;
		fileDiff(sessionKey, selected)
			.then((result) => {
				if (!cancelled) setDiff(result);
			})
			.catch((reason: Error) => {
				if (!cancelled) setError(reason.message);
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey, selected]);

	const send = async () => {
		const comments = commentsFor(sessionKey);
		if (comments.length === 0) return;
		setSending(true);
		const text = commentsMessage(comments, t("commentsIntro"), (comment) =>
			t(comment.side === "old" ? "deletedLineLabel" : "lineLabel", { line: comment.line }),
		);
		const response = await dispatchChatMessage({ sessionKey, text });
		setSending(false);
		if (response.ok) clearComments(sessionKey);
		else showToast(response.error?.message ?? t("sendFailed"), "error");
	};

	const selectedFile = files?.find((file) => file.absolutePath === selected) ?? null;

	return (
		<>
			<div className="side-pane__bar">
				{files ? (
					<span className="side-pane__title">{t("changedFiles", { count: files.length })}</span>
				) : error ? null : (
					<Loading />
				)}
				<IconButton className="ml-auto" icon="refresh" label={t("refresh")} onClick={refresh} />
			</div>
			{error ? (
				<Notice tone="error" compact className="m-2">
					{error}
				</Notice>
			) : null}
			{files && files.length === 0 ? <EmptyState icon="diff" title={t("noChanges")} /> : null}
			{files && files.length > 0 ? (
				<ul className="side-changes side-changes--above" aria-label={t("changedFilesList")}>
					{files.map((file) => (
						<li key={file.absolutePath}>
							<FileRow
								selected={selected === file.absolutePath}
								aria-pressed={selected === file.absolutePath}
								onClick={() => setSelected(file.absolutePath)}
							>
								<ChangeDot status={file.status} />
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
			) : null}
			<div className="side-pane__body">
				{selectedFile && diff ? <DiffView sessionKey={sessionKey} file={selectedFile} diff={diff} /> : null}
			</div>
			{pending > 0 ? (
				<div className="side-pane__footer">
					<span className="mr-auto">{t("pendingComments", { count: pending })}</span>
					<Button size="sm" variant="ghost" onClick={() => clearComments(sessionKey)}>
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
			</div>
			{mode === "git" ? (
				<GitView sessionKey={sessionKey} visible={visible} />
			) : (
				<SessionChanges sessionKey={sessionKey} visible={visible} />
			)}
		</div>
	);
}
