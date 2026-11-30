// ── Changes pane: what the agent changed in this session ────
//
// One row per changed file; the selected file's diff below. A line number
// opens a comment box; pending comments go to the agent in one message.

import { useEffect, useState } from "preact/hooks";
import type { PaneContext } from "../../../../contrib/panes";
import { onEvent } from "../../../../events";
import { useTranslation } from "../../../../i18n";
import { WsEventName } from "../../../../types/ws-events";
import { showToast } from "../../../../ui";
import { dispatchChatMessage } from "../../chat-send";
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

interface Draft {
	key: string;
	line: number;
	side: "new" | "old";
	code: string;
}

function lineKey(line: DiffLine): string {
	return line.newLine === null ? `o${line.oldLine}` : `n${line.newLine}`;
}

function DiffView({ sessionKey, file, diff }: { sessionKey: string; file: ChangedFile; diff: FileDiff }) {
	const { t } = useTranslation("panes");
	const [draft, setDraft] = useState<Draft | null>(null);
	const [text, setText] = useState("");
	const comments = commentsFor(sessionKey).filter((comment) => comment.path === file.path);

	if (diff.kind === "binary") return <p className="side-pane__notice">{t("binaryFile")}</p>;
	if (diff.kind === "tooLarge") return <p className="side-pane__notice">{t("largeFile")}</p>;

	const save = () => {
		if (!(draft && text.trim())) return;
		addComment(sessionKey, { path: file.path, line: draft.line, side: draft.side, code: draft.code, text });
		setDraft(null);
		setText("");
	};

	return (
		<div className="side-diff" data-testid="changes-diff">
			{diff.hunks.map((hunk) => (
				<table key={`${hunk.oldStart}-${hunk.newStart}`} className="side-diff__hunk">
					<tbody>
						<tr className="side-diff__header">
							<td colSpan={3}>
								@@ -{hunk.oldStart} +{hunk.newStart} @@
							</td>
						</tr>
						{hunk.lines.map((line) => {
							const key = lineKey(line);
							const number = line.newLine ?? line.oldLine ?? 0;
							const side = line.newLine === null ? "old" : "new";
							const notes = comments.filter((comment) => comment.line === number && comment.side === side);
							return [
								<tr key={key} className={`side-diff__line side-diff__line--${line.kind}`}>
									<td className="side-diff__number">{line.oldLine ?? ""}</td>
									<td className="side-diff__number">
										<button
											type="button"
											className="side-diff__comment-btn"
											aria-label={t(side === "old" ? "commentDeletedLine" : "commentLine", { line: number })}
											title={t(side === "old" ? "commentDeletedLine" : "commentLine", { line: number })}
											onClick={() => setDraft({ key, line: number, side, code: line.text })}
										>
											{line.newLine ?? ""}
										</button>
									</td>
									<td className="side-diff__text">
										<span aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span>
										{line.text}
									</td>
								</tr>,
								...notes.map((comment) => (
									<tr key={comment.id} className="side-diff__note">
										<td colSpan={3}>
											<div className="side-note">
												<span className="side-note__text">{comment.text}</span>
												<button
													type="button"
													className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
													aria-label={t("removeComment")}
													onClick={() => removeComment(sessionKey, comment.id)}
												>
													<span className="an-i an-i-trash an-i--sm" aria-hidden="true" />
												</button>
											</div>
										</td>
									</tr>
								)),
								draft?.key === key ? (
									<tr key={`${key}-draft`} className="side-diff__note">
										<td colSpan={3}>
											<form
												className="side-note side-note--draft"
												onSubmit={(event) => {
													event.preventDefault();
													save();
												}}
											>
												<textarea
													className="side-note__input"
													aria-label={t(side === "old" ? "commentDeletedLine" : "commentLine", { line: number })}
													placeholder={t("commentPlaceholder")}
													value={text}
													rows={2}
													// biome-ignore lint/a11y/noAutofocus: the box opens on a click meant to type.
													autoFocus
													onInput={(event) => setText((event.target as HTMLTextAreaElement).value)}
													onKeyDown={(event) => {
														if (event.key === "Escape") setDraft(null);
														if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
													}}
												/>
												<div className="side-note__actions">
													<button
														type="button"
														className="an-btn an-btn--ghost an-btn--sm"
														onClick={() => setDraft(null)}
													>
														{t("cancel")}
													</button>
													<button type="submit" className="an-btn an-btn--primary an-btn--sm" disabled={!text.trim()}>
														{t("addComment")}
													</button>
												</div>
											</form>
										</td>
									</tr>
								) : null,
							];
						})}
					</tbody>
				</table>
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
				<span className="side-pane__title">{files ? t("changedFiles", { count: files.length }) : t("loading")}</span>
				<span className="an-grow" />
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					aria-label={t("refresh")}
					title={t("refresh")}
					onClick={refresh}
				>
					<span className="an-i an-i-refresh an-i--sm" aria-hidden="true" />
				</button>
			</div>
			{error ? (
				<p className="side-pane__notice" role="alert">
					{error}
				</p>
			) : null}
			{files && files.length === 0 ? <p className="side-pane__notice">{t("noChanges")}</p> : null}
			{files && files.length > 0 ? (
				<ul className="side-changes" aria-label={t("changedFilesList")}>
					{files.map((file) => (
						<li key={file.absolutePath}>
							<button
								type="button"
								className={`side-changes__row ${selected === file.absolutePath ? "is-selected" : ""}`}
								aria-pressed={selected === file.absolutePath}
								onClick={() => setSelected(file.absolutePath)}
							>
								<span
									className={`side-change-dot side-change-dot--${file.status}`}
									title={t(`status_${file.status}`)}
								/>
								<span className="truncate" title={file.absolutePath}>
									{file.path}
								</span>
								<span className="an-grow" />
								{file.binary ? null : (
									<span className="side-changes__counts">
										<span className="text-[var(--ok)]">+{file.additions}</span>{" "}
										<span className="text-[var(--danger)]">−{file.deletions}</span>
									</span>
								)}
							</button>
						</li>
					))}
				</ul>
			) : null}
			<div className="side-pane__body">
				{selectedFile && diff ? <DiffView sessionKey={sessionKey} file={selectedFile} diff={diff} /> : null}
			</div>
			{pending > 0 ? (
				<div className="side-pane__footer">
					<span>{t("pendingComments", { count: pending })}</span>
					<span className="an-grow" />
					<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={() => clearComments(sessionKey)}>
						{t("discard")}
					</button>
					<button
						type="button"
						className="an-btn an-btn--primary an-btn--sm"
						disabled={sending}
						onClick={() => void send()}
					>
						{t("sendComments", { count: pending })}
					</button>
				</div>
			) : null}
		</>
	);
}

/** Agent edits from the session checkpoints, or the repository's git state. */
export function ChangesPane({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("git");
	const mode = changesMode.value[sessionKey] ?? "session";
	const setMode = (next: string) => {
		changesMode.value = { ...changesMode.value, [sessionKey]: next === "git" ? "git" : "session" };
	};
	const request = diffRequest.value;
	useEffect(() => {
		if (request && request.sessionKey === sessionKey) setMode("session");
	}, [request, sessionKey]);

	return (
		<div className="side-pane side-pane--changes">
			<fieldset className="side-pane__tabs" aria-label={t("view")}>
				{(["session", "git"] as const).map((id) => (
					<button
						key={id}
						type="button"
						className={`side-pane__view ${mode === id ? "is-active" : ""}`}
						aria-pressed={mode === id}
						onClick={() => setMode(id)}
					>
						{t(id === "git" ? "viewGit" : "viewSession")}
					</button>
				))}
			</fieldset>
			{mode === "git" ? (
				<GitView sessionKey={sessionKey} visible={visible} />
			) : (
				<SessionChanges sessionKey={sessionKey} visible={visible} />
			)}
		</div>
	);
}
