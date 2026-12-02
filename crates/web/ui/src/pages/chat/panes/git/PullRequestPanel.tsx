// ── The branch's pull request: open one, or follow its checks ─

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../../../i18n";
import { targetChecked, targetValue } from "../../../../typed-events";
import { showToast } from "../../../../ui";
import { type CheckState, createPull, draftText, type GitRepo, gitPulls, refreshPull } from "./api";
import { AutofixToggle, CommentList, WrapUp } from "./PullRequestWatch";

interface PullRequestPanelProps {
	sessionKey: string;
	repo: GitRepo;
}

const CHECK_ICONS: Record<CheckState, string> = {
	success: "an-i-check",
	failure: "an-i-x",
	pending: "an-i-clock",
	neutral: "an-i-info",
};

export function CheckIcon({ state }: { state: CheckState }) {
	return <span className={`an-i an-i--sm ${CHECK_ICONS[state]} git-check git-check--${state}`} aria-hidden="true" />;
}

export function PullRequestPanel({ sessionKey, repo }: PullRequestPanelProps) {
	const { t } = useTranslation("git");
	const info = gitPulls.value[sessionKey];
	const [title, setTitle] = useState("");
	const [body, setBody] = useState("");
	const [base, setBase] = useState(repo.base);
	const [isDraft, setIsDraft] = useState(false);
	const [busy, setBusy] = useState<"draft" | "create" | null>(null);

	useEffect(() => {
		void refreshPull(sessionKey).catch(() => undefined);
	}, [sessionKey, repo.head, repo.upstream]);

	useEffect(() => setBase(repo.base), [repo.base]);

	if (!info) return null;
	if (info.unavailable)
		return (
			<section className="git-section" aria-label={t("pullRequest")}>
				<h3 className="git-section__title">{t("pullRequest")}</h3>
				<p className="side-pane__notice">{t(`unavailable_${info.unavailable}`)}</p>
			</section>
		);

	const suggest = async () => {
		setBusy("draft");
		try {
			const draft = await draftText(sessionKey, "pullRequest");
			setTitle(draft.title);
			setBody(draft.body);
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(null);
		}
	};

	const create = async () => {
		setBusy("create");
		try {
			const pull = await createPull(sessionKey, { title, body, base, draft: isDraft });
			showToast(t("pullCreated", { number: pull.number }), "success");
			setTitle("");
			setBody("");
			await refreshPull(sessionKey);
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(null);
		}
	};

	const pull = info.pr;
	if (pull) {
		const checks = info.checks;
		return (
			<section className="git-section" aria-label={t("pullRequest")}>
				<h3 className="git-section__title">{t("pullRequest")}</h3>
				<div className="git-pr">
					<span className={`git-pr__state git-pr__state--${pull.state}`}>{t(`pr_${pull.state}`)}</span>
					<a className="git-pr__link" href={pull.url} target="_blank" rel="noopener noreferrer">
						#{pull.number} {pull.title}
					</a>
				</div>
				{pull.state === "merged" || pull.state === "closed" ? <WrapUp sessionKey={sessionKey} pull={pull} /> : null}
				{info.watch && info.watch.status === "open" ? (
					<AutofixToggle sessionKey={sessionKey} watch={info.watch} />
				) : null}
				{pull.conflicted ? (
					<p className="side-pane__notice" role="alert">
						{t("prConflicted", { base: pull.base })}
					</p>
				) : null}
				{checks?.state ? (
					<ul className="git-checks" aria-label={t("checks")}>
						{checks.items.map((check) => (
							<li key={check.name} className="git-checks__row">
								<CheckIcon state={check.state} />
								{check.url ? (
									<a href={check.url} target="_blank" rel="noopener noreferrer" className="truncate">
										{check.name}
									</a>
								) : (
									<span className="truncate">{check.name}</span>
								)}
								<span className="an-grow" />
								<span className="git-checks__state">{t(`check_${check.state}`)}</span>
							</li>
						))}
					</ul>
				) : (
					<p className="side-pane__notice">{t("noChecks")}</p>
				)}
				<h4 className="git-section__title">{t("comments")}</h4>
				<CommentList comments={info.comments ?? []} />
			</section>
		);
	}

	const pushed = Boolean(repo.upstream) && repo.ahead === 0;
	return (
		<section className="git-section" aria-label={t("pullRequest")}>
			<h3 className="git-section__title">{t("pullRequest")}</h3>
			{pushed ? (
				<form
					className="git-form"
					onSubmit={(event) => {
						event.preventDefault();
						void create();
					}}
				>
					<input
						className="git-input"
						aria-label={t("prTitle")}
						placeholder={t("prTitle")}
						value={title}
						onInput={(event) => setTitle(targetValue(event))}
					/>
					<textarea
						className="git-input git-input--area"
						aria-label={t("prBody")}
						placeholder={t("prBody")}
						rows={6}
						value={body}
						onInput={(event) => setBody(targetValue(event))}
					/>
					<div className="git-form__row">
						<label className="git-form__inline">
							{t("baseBranch")}
							<input
								className="git-input git-input--short"
								aria-label={t("baseBranch")}
								value={base}
								onInput={(event) => setBase(targetValue(event))}
							/>
						</label>
						<label className="git-form__inline">
							<input type="checkbox" checked={isDraft} onChange={(event) => setIsDraft(targetChecked(event))} />
							{t("draftPr")}
						</label>
					</div>
					<div className="git-form__row">
						<button
							type="button"
							className="an-btn an-btn--ghost an-btn--sm"
							disabled={busy !== null}
							onClick={() => void suggest()}
						>
							{busy === "draft" ? t("drafting") : t("draftWithAgent")}
						</button>
						<span className="an-grow" />
						<button
							type="submit"
							className="an-btn an-btn--primary an-btn--sm"
							disabled={busy !== null || !title.trim() || !base.trim()}
						>
							{t("createPr")}
						</button>
					</div>
				</form>
			) : (
				<p className="side-pane__notice">{t("pushFirst")}</p>
			)}
		</section>
	);
}
