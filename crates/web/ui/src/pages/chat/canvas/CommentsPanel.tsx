// ── Comment pins and frame errors under the preview ─────────

import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { IconButton } from "../../../components/ui/IconButton";
import { Avatar, List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { TextAreaField } from "../../../components/ui/Textarea";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { dispatchChatMessage } from "../chat-send";
import { commentsPrompt, elementLabel } from "./prompts";
import {
	activeDesign,
	clearFrameErrors,
	comments,
	frameErrors,
	pendingComment,
	removeComment,
	resolveSentComments,
	saveComment,
	shownVersion,
} from "./store";
import type { PickedElement } from "./types";

interface CommentsPanelProps {
	/** Comment the frame asked to show (`pin.open`). */
	focusedId: string | null;
	onHighlight: (target: { mid?: string; selector?: string }) => void;
	/** The control that had the focus here is gone, and nothing here is left to take it. */
	onLeave: () => void;
}

function focusIsLost(): boolean {
	return document.activeElement === document.body;
}

/** Keyed by the picked element, so each pick starts with an empty form. */
function PendingCommentForm({ element, onLeave }: { element: PickedElement; onLeave: () => void }) {
	const { t } = useTranslation("canvas");
	const [body, setBody] = useState("");
	const [saving, setSaving] = useState(false);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		inputRef.current?.focus();
	}, []);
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
	return (
		<form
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
					label={<span title={element.text}>{t("commentOn", { element: elementLabel(element) })}</span>}
					placeholder={t("commentPlaceholder")}
					value={body}
					maxLength={2000}
					onInput={setBody}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							void submit();
						} else if (event.key === "Escape") {
							// Else the chat takes it too, and stops the agent.
							event.preventDefault();
							cancel();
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
	if (!(errors.length && design)) return null;
	const sendErrors = () => {
		const lines = errors.map((error) => {
			const where = error.source ? ` (${error.source}${error.line ? `:${error.line}` : ""})` : "";
			return `- ${error.message}${where}`;
		});
		void dispatchChatMessage({
			sessionKey: activeSessionKey.value,
			text: [`The preview of design "${design.title}" (design_id: ${design.id}) reports errors:`, ...lines].join("\n"),
		});
		clearFrameErrors();
	};
	return (
		<Notice
			tone="warn"
			title={t("frameErrors", { count: errors.length })}
			actions={
				<Button size="sm" onClick={sendErrors}>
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

export function CommentsPanel({ focusedId, onHighlight, onLeave }: CommentsPanelProps) {
	const { t } = useTranslation("canvas");
	const list = comments.value;
	const design = activeDesign.value;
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
	const version = shownVersion.value ?? design?.currentVersion ?? 0;
	const sendToAgent = async () => {
		if (!(design && list.length)) return;
		const sent = [...list];
		const res = await dispatchChatMessage({
			sessionKey: activeSessionKey.value,
			text: commentsPrompt(design, version, sent),
		});
		if (res.ok) await resolveSentComments(sent);
	};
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
				<>
					<div className="flex items-center justify-between gap-2">
						<h3 className="an-type-label text-ink-strong">{t("comments", { count: list.length })}</h3>
						<Button variant="primary" size="sm" icon="send" onClick={() => void sendToAgent()}>
							{t("sendToAgent")}
						</Button>
					</div>
					<div ref={listRef} className="max-h-48 overflow-y-auto">
						<List label={t("comments", { count: list.length })}>
							{list.map((comment, index) => (
								<ListRow
									key={comment.id}
									data-comment-id={comment.id}
									leading={<Avatar>{index + 1}</Avatar>}
									title={
										<>
											<span className="sr-only">{t("showComment", { n: index + 1 })} · </span>
											<span className="whitespace-pre-wrap">{comment.body}</span>
										</>
									}
									meta={
										comment.mid || comment.selector
											? elementLabel({ mid: comment.mid, selector: comment.selector ?? "" })
											: undefined
									}
									selected={comment.id === focusedId}
									onSelect={() => onHighlight({ mid: comment.mid, selector: comment.selector })}
									actions={
										<IconButton
											icon="trash"
											tone="danger"
											label={t("deleteComment", { n: index + 1 })}
											data-remove-comment={comment.id}
											onClick={() => {
												removed.current = { id: comment.id, index };
												void removeComment(comment.id);
											}}
										/>
									}
								/>
							))}
						</List>
					</div>
				</>
			) : null}
		</div>
	);
}
