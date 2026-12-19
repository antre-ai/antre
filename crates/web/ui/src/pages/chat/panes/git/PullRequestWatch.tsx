// ── Following an open pull request: auto-fix, comments, wrap-up ─

import { useState } from "preact/hooks";
import { Badge } from "../../../../components/ui/Badge";
import { Button, newTabAttributes } from "../../../../components/ui/Button";
import { Switch } from "../../../../components/ui/Checkbox";
import { IconLink } from "../../../../components/ui/IconButton";
import { List, ListRow } from "../../../../components/ui/List";
import { Notice } from "../../../../components/ui/Notice";
import { PathText } from "../../../../components/ui/PathText";
import { useTranslation } from "../../../../i18n";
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
		<Switch
			label={t("autofix")}
			hint={watch.autofix ? t("autofixOn", { count: watch.wakes }) : t("autofixOff")}
			checked={watch.autofix}
			busy={busy}
			onChange={(enabled) => void toggle(enabled)}
		/>
	);
}

function place(comment: PrComment): string | null {
	if (!comment.path) return null;
	return comment.line ? `${comment.path}:${comment.line}` : comment.path;
}

export function CommentList({ comments }: { comments: PrComment[] }) {
	const { t } = useTranslation("git");
	if (comments.length === 0) return <p className="text-small text-ink-muted">{t("noComments")}</p>;
	return (
		<List label={t("comments")}>
			{comments.map((comment) => {
				const where = place(comment);
				return (
					<ListRow
						key={`${comment.kind}-${comment.id}`}
						title={comment.body.includes(AGENT_MARKER) ? t("agentReply") : comment.author}
						badges={
							comment.changesRequested ? (
								<Badge size="sm" tone="warn">
									{t("changesRequested")}
								</Badge>
							) : null
						}
						meta={
							<>
								{where ? <PathText path={where} className="font-code" /> : null}
								<p className="whitespace-pre-wrap text-small text-ink">
									{comment.body.replace(AGENT_MARKER, "").trim()}
								</p>
							</>
						}
						actions={
							<IconLink
								icon="external"
								label={t("openComment", { author: comment.author })}
								href={comment.url}
								{...newTabAttributes()}
							/>
						}
					/>
				);
			})}
		</List>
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
		<div role="status">
			<Notice
				tone={pull.state === "merged" ? "ok" : "neutral"}
				compact
				actions={
					<Button size="sm" variant="primary" disabled={archived} onClick={() => void archive()}>
						{t("archiveSession")}
					</Button>
				}
			>
				{t(pull.state === "merged" ? "wrapUpMerged" : "wrapUpClosed", { number: pull.number })}
			</Notice>
		</div>
	);
}
