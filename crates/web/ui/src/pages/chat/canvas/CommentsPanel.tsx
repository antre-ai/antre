// ── Comments and frame errors under the preview ─────────────

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions, Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { IconButton } from "../../../components/ui/IconButton";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { TextAreaField } from "../../../components/ui/Textarea";
import { confirmAction } from "../../../confirm";
import { t as translate, useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { showToast } from "../../../ui";
import { dispatchChatMessage } from "../chat-send";
import { elementName, elementPhrase } from "./element-name";
import { focusIsLost } from "./focus";
import { commentsPrompt, elementLabel } from "./prompts";
import {
	activeDesign,
	clearFrameErrors,
	commentDraft,
	comments,
	coversChat,
	frameErrors,
	keepCommentDraft,
	pendingComment,
	removeComments,
	resolveSentComments,
	saveComment,
	shownVersion,
} from "./store";
import type { DesignComment, PickedElement } from "./types";
import { useEscape } from "./use-escape";

interface CommentsPanelProps {
	/** Comment the frame asked to show (`pin.open`). */
	focusedId: string | null;
	onHighlight: (target: { mid?: string; selector?: string }) => void;
	/** The control that had the focus here is gone, and nothing here is left to take it. */
	onLeave: () => void;
}

/** The chat shows the message, or why it failed: a toast says it where the pane hides the chat. */
async function sendToAgent(text: string, sent: string): Promise<boolean> {
	const response = await dispatchChatMessage({ sessionKey: activeSessionKey.value, text });
	if (coversChat()) {
		if (response.ok) showToast(sent, "success");
		else showToast(response.error?.message ?? translate("canvas:sendFailed"), "error");
	}
	return response.ok;
}

/** Keyed by the picked element, so each pick starts with its own text. */
function PendingCommentForm({ element, onLeave }: { element: PickedElement; onLeave: () => void }) {
	const { t } = useTranslation("canvas");
	const draft = commentDraft(element);
	const [body, setBody] = useState(draft ?? "");
	const [saving, setSaving] = useState(false);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		// Not when the form comes back with its tab, which has the focus.
		if (draft === undefined) inputRef.current?.focus();
		keepCommentDraft(element, body);
	}, [body, element]);
	const submit = async () => {
		if (saving || !body.trim()) return;
		setSaving(true);
		const saved = await saveComment(body);
		setSaving(false);
		if (!saved) return;
		setBody("");
		if (focusIsLost()) onLeave();
	};
	const cancel = () => {
		pendingComment.value = null;
		onLeave();
	};
	useEscape((event) => {
		if (!formRef.current?.contains(event.target as Node)) return false;
		cancel();
		return true;
	});
	return (
		<form
			ref={formRef}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<Card
				footer={
					<>
						<Button variant="ghost" size="sm" onClick={cancel}>
							{t("common:actions.cancel")}
						</Button>
						<Button type="submit" variant="primary" size="sm" busy={saving} disabled={!body.trim()}>
							{t("addComment")}
						</Button>
					</>
				}
			>
				<TextAreaField
					ref={inputRef}
					label={<span title={elementLabel(element)}>{t("commentOn", { element: elementPhrase(element) })}</span>}
					placeholder={t("commentPlaceholder")}
					value={body}
					maxLength={2000}
					onInput={setBody}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
			</Card>
		</form>
	);
}

function FrameErrors() {
	const { t } = useTranslation("canvas");
	const errors = frameErrors.value;
	const design = activeDesign.value;
	const [sending, setSending] = useState(false);
	if (!(errors.length && design)) return null;
	const sendErrors = async () => {
		const lines = errors.map((error) => {
			const where = error.source ? ` (${error.source}${error.line ? `:${error.line}` : ""})` : "";
			return `- ${error.message}${where}`;
		});
		setSending(true);
		const sent = await sendToAgent(
			[`The preview of design "${design.title}" (design_id: ${design.id}) reports errors:`, ...lines].join("\n"),
			t("errorsSent"),
		);
		setSending(false);
		if (sent) clearFrameErrors();
	};
	return (
		<Notice
			tone="warn"
			title={t("frameErrors", { count: errors.length })}
			actions={
				<Button size="sm" busy={sending} onClick={() => void sendErrors()}>
					{t("sendErrors")}
				</Button>
			}
			onDismiss={clearFrameErrors}
		>
			<CodeBlock
				label={t("errorList")}
				text={errors.map((error) => error.message).join("\n")}
				wrap
				className="max-h-24"
			/>
		</Notice>
	);
}

/** Drawn like the pin that the frame puts on the element. */
function Pin({ number }: { number: number }) {
	return (
		<span className="canvas-pin" aria-hidden="true">
			{number}
		</span>
	);
}

/** Where the comment is: the text of the element, or its name in the code. Shows it in the frame. */
function CommentPlace({ comment, number, onShow }: { comment: DesignComment; number: number; onShow: () => void }) {
	const { t } = useTranslation("canvas");
	const { mid, selector = "", elementText: text } = comment;
	const name = elementName({ mid, selector, text });
	if (!name) return null;
	const place = text ? t("quoted", { text: name }) : name;
	return (
		<span title={elementLabel({ mid, selector })}>
			<Button
				variant="link"
				longLabel="wrap"
				aria-label={`${place} · ${t("showComment", { n: number })}`}
				onClick={onShow}
			>
				{place}
			</Button>
		</span>
	);
}

export function CommentsPanel({ focusedId, onHighlight, onLeave }: CommentsPanelProps) {
	const { t } = useTranslation("canvas");
	const list = comments.value;
	const listRef = useRef<HTMLDivElement>(null);
	const removed = useRef<{ id: string; index: number } | null>(null);
	useEffect(() => {
		if (!focusedId) return;
		listRef.current?.querySelector(`[data-comment-id="${CSS.escape(focusedId)}"]`)?.scrollIntoView({
			block: "nearest",
		});
	}, [focusedId]);
	useEffect(() => {
		const { current: gone } = removed;
		if (!gone || list.some((comment) => comment.id === gone.id)) return;
		removed.current = null;
		if (!focusIsLost()) return;
		const buttons = listRef.current?.querySelectorAll<HTMLElement>("[data-remove-comment]");
		const next = buttons?.[Math.min(gone.index, buttons.length - 1)];
		if (next) next.focus();
		else onLeave();
	}, [list]);
	return (
		<div className="flex flex-col gap-2" data-testid="canvas-comments">
			<div className="canvas-news" aria-live="polite">
				<FrameErrors />
			</div>
			{pendingComment.value ? (
				<PendingCommentForm
					key={`${pendingComment.value.selector}@${pendingComment.value.rect.x},${pendingComment.value.rect.y}`}
					element={pendingComment.value}
					onLeave={onLeave}
				/>
			) : null}
			{list.length > 0 ? (
				<div ref={listRef} className="max-h-48 overflow-y-auto">
					<List label={t("comments", { count: list.length })}>
						{list.map((comment, index) => (
							<ListRow
								key={comment.id}
								data-comment-id={comment.id}
								leading={<Pin number={index + 1} />}
								title={<span className="whitespace-pre-wrap">{comment.body}</span>}
								meta={
									<CommentPlace
										comment={comment}
										number={index + 1}
										onShow={() => onHighlight({ mid: comment.mid, selector: comment.selector })}
									/>
								}
								selected={comment.id === focusedId}
								aria-current={comment.id === focusedId ? "true" : undefined}
								actions={
									<IconButton
										icon="trash"
										tone="danger"
										label={t("deleteComment", { n: index + 1 })}
										data-remove-comment={comment.id}
										onClick={() => {
											removed.current = { id: comment.id, index };
											void removeComments([comment.id]);
										}}
									/>
								}
							/>
						))}
					</List>
				</div>
			) : null}
		</div>
	);
}

/** Always in sight under the preview, as under the changes of the agent. */
export function CommentsFooter({ onLeave }: Pick<CommentsPanelProps, "onLeave">) {
	const { t } = useTranslation("canvas");
	const [sending, setSending] = useState(false);
	const emptied = useRef(false);
	const list = comments.value;
	const design = activeDesign.value;
	const count = list.length;
	useEffect(() => {
		if (count > 0 || !emptied.current) return;
		emptied.current = false;
		if (focusIsLost()) onLeave();
	}, [count]);
	if (!(design && count > 0)) return null;
	const send = async () => {
		setSending(true);
		const version = shownVersion.value ?? design.currentVersion;
		const sent = await sendToAgent(commentsPrompt(design, version, list), t("commentsSent", { count }));
		if (sent) {
			emptied.current = true;
			await resolveSentComments(list);
		}
		setSending(false);
	};
	const discard = async () => {
		const answer =
			count === 1 ||
			(await confirmAction({
				title: t("discardTitle", { count }),
				text: t("discardText"),
				confirmLabel: t("discardConfirm"),
				tone: "danger",
			}));
		if (!answer) return;
		emptied.current = true;
		await removeComments(list.map((comment) => comment.id));
	};
	return (
		<div className="canvas-pane__footer" data-testid="canvas-comments-footer">
			<span>{t("comments", { count })}</span>
			<Actions className="ml-auto">
				<Button variant="ghost" size="sm" onClick={() => void discard()}>
					{t("discard")}
				</Button>
				<Button variant="primary" size="sm" busy={sending} onClick={() => void send()}>
					{t("sendToAgent")}
				</Button>
			</Actions>
		</div>
	);
}
