// ── The branch's pull request: open one, or follow its checks ─

import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../../../components/RichText";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { Checkbox } from "../../../../components/ui/Checkbox";
import { ExternalLink } from "../../../../components/ui/ExternalLink";
import { Icon } from "../../../../components/ui/Icon";
import { TextField } from "../../../../components/ui/Input";
import { List, ListRow } from "../../../../components/ui/List";
import { Notice } from "../../../../components/ui/Notice";
import { TextAreaField } from "../../../../components/ui/Textarea";
import { useTranslation } from "../../../../i18n";
import { showToast } from "../../../../ui";
import { createPull, draftText, type GitRepo, type GitStep, gitPulls, refreshPull } from "./api";
import { AutofixToggle, CommentList, WrapUp } from "./PullRequestWatch";
import { Section, SubSection } from "./Section";
import { CHECK_ICONS, CHECK_TONES, PULL_TONES } from "./states";

interface PullRequestPanelProps {
	sessionKey: string;
	repo: GitRepo;
	step: GitStep | null;
}

export function PullRequestPanel({ sessionKey, repo, step }: PullRequestPanelProps) {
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
			<Section title={t("pullRequest")}>
				<Notice tone="neutral" compact>
					<RichText text={t(`unavailable_${info.unavailable}`)} />
				</Notice>
			</Section>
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
		const { checks } = info;
		const watch = info.watch?.status === "open" ? info.watch : null;
		return (
			<Section title={t("pullRequest")}>
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<Badge tone={PULL_TONES[pull.state]}>{t(`pr_${pull.state}`)}</Badge>
					<ExternalLink href={pull.url}>
						#{pull.number} {pull.title}
					</ExternalLink>
				</div>
				{pull.state === "merged" || pull.state === "closed" ? (
					<WrapUp sessionKey={sessionKey} pull={pull} step={step} />
				) : null}
				{pull.conflicted ? (
					<Notice tone="warn" live="alert" compact>
						{t("prConflicted", { base: pull.base })} {watch && !watch.autofix ? t("prConflictedHint") : null}
					</Notice>
				) : null}
				{watch ? <AutofixToggle sessionKey={sessionKey} watch={watch} /> : null}
				<SubSection title={t("checks")}>
					{checks?.state ? (
						<List label={t("checks")}>
							{checks.items.map((check) => (
								<ListRow
									key={check.name}
									leading={<Icon name={CHECK_ICONS[check.state]} size="sm" className={CHECK_TONES[check.state]} />}
									title={check.url ? <ExternalLink href={check.url}>{check.name}</ExternalLink> : check.name}
									trailing={t(`check_${check.state}`)}
								/>
							))}
						</List>
					) : (
						<p className="text-small text-ink-muted">{t("noChecks")}</p>
					)}
				</SubSection>
				<SubSection title={t("comments")}>
					<CommentList comments={info.comments ?? []} />
				</SubSection>
			</Section>
		);
	}

	const pushed = Boolean(repo.upstream) && repo.ahead === 0;
	const notReady = title.trim() ? (base.trim() ? undefined : t("baseFirst")) : t("titleFirst");
	return (
		<Section title={t("pullRequest")}>
			{pushed ? (
				<form
					className="flex flex-col gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						void create();
					}}
				>
					<TextField label={t("prTitle")} value={title} onInput={setTitle} />
					<TextAreaField label={t("prBody")} rows={6} value={body} onInput={setBody} />
					<TextField label={t("baseBranch")} mono value={base} onInput={setBase} />
					<Checkbox label={t("draftPr")} checked={isDraft} onChange={setIsDraft} />
					<div className="side-section__actions">
						<Button
							size="sm"
							className="mr-auto"
							busy={busy === "draft"}
							disabled={busy === "create"}
							onClick={() => void suggest()}
						>
							{busy === "draft" ? t("drafting") : t("draftWithAgent")}
						</Button>
						<Button
							type="submit"
							size="sm"
							variant={step === "createPull" ? "primary" : "neutral"}
							busy={busy === "create"}
							disabled={busy === "draft"}
							disabledReason={notReady}
						>
							{t("createPr")}
						</Button>
					</div>
				</form>
			) : (
				<p className="text-small text-ink-muted">{t("pushFirst")}</p>
			)}
		</Section>
	);
}
