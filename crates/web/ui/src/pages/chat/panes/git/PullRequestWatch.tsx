// ── Following an open pull request: auto-fix, comments, wrap-up ─

import { useState } from "preact/hooks";
import { useTranslation } from "../../../../i18n";
import { targetChecked } from "../../../../typed-events";
import { showToast } from "../../../../ui";
import { archiveSession, type PrComment, type PrWatch, type PullRequest, setAutofix } from "./api";

/** The marker the server appends to the agent's own replies. */
const AGENT_MARKER = "<!-- antre:agent -->";

interface WatchProps {
	sessionKey: string;
	watch: PrWatch;
}

export function AutofixToggle({ sessionKey, watch }: WatchProps) {
	const { t } = useTranslation("git");
	const [busy, setBusy] = useState(false);

	const toggle = async (enabled: boolean) => {
		setBusy(true);
		try {
			await setAutofix(sessionKey, enabled);
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="git-watch">
			<label className="git-form__inline">
				<input
					type="checkbox"
					role="switch"
					aria-checked={watch.autofix}
					checked={watch.autofix}
					disabled={busy}
					onChange={(event) => void toggle(targetChecked(event))}
				/>
				{t("autofix")}
			</label>
			<p className="git-watch__hint">{watch.autofix ? t("autofixOn", { count: watch.wakes }) : t("autofixOff")}</p>
		</div>
	);
}

function place(comment: PrComment): string | null {
	if (!comment.path) return null;
	return comment.line ? `${comment.path}:${comment.line}` : comment.path;
}

export function CommentList({ comments }: { comments: PrComment[] }) {
	const { t } = useTranslation("git");
	if (comments.length === 0) return <p className="side-pane__notice">{t("noComments")}</p>;
	return (
		<ul className="git-comments" aria-label={t("comments")}>
			{comments.map((comment) => {
				const fromAgent = comment.body.includes(AGENT_MARKER);
				const where = place(comment);
				return (
					<li key={`${comment.kind}-${comment.id}`} className="git-comments__item">
						<div className="git-comments__head">
							<span className="git-comments__author">{fromAgent ? t("agentReply") : comment.author}</span>
							{comment.changesRequested ? <span className="git-badge">{t("changesRequested")}</span> : null}
							{where ? <span className="git-comments__place truncate">{where}</span> : null}
							<span className="an-grow" />
							<a href={comment.url} target="_blank" rel="noopener noreferrer">
								{t("openComment")}
							</a>
						</div>
						<p className="git-comments__body">{comment.body.replace(AGENT_MARKER, "").trim()}</p>
					</li>
				);
			})}
		</ul>
	);
}

export function WrapUp({ sessionKey, pull }: { sessionKey: string; pull: PullRequest }) {
	const { t } = useTranslation("git");
	const [archived, setArchived] = useState(false);
	const archive = async () => {
		try {
			await archiveSession(sessionKey);
			setArchived(true);
			showToast(t("sessionArchived"), "success");
		} catch (reason) {
			showToast((reason as Error).message, "error");
		}
	};
	return (
		<div className="git-wrapup" role="status">
			<p>{t(pull.state === "merged" ? "wrapUpMerged" : "wrapUpClosed", { number: pull.number })}</p>
			<button
				type="button"
				className="an-btn an-btn--primary an-btn--sm"
				disabled={archived}
				onClick={() => void archive()}
			>
				{t("archiveSession")}
			</button>
		</div>
	);
}
