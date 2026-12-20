// ── Git view of the Changes pane ────────────────────────────
//
// The session branch, its staged and unstaged files, a hunk-by-hunk diff,
// the commit box and the pull request. Push, pull request creation and
// worktree removal only ever run from a click here.

import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { RetryNotice } from "../../../../components/ui/Failures";
import { Icon } from "../../../../components/ui/Icon";
import { IconButton } from "../../../../components/ui/IconButton";
import { focusNext } from "../../../../components/ui/kept-focus";
import { MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { Notice } from "../../../../components/ui/Notice";
import { PathText } from "../../../../components/ui/PathText";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { TextAreaField } from "../../../../components/ui/Textarea";
import { tipAttributes } from "../../../../components/ui/Tooltip";
import { confirmAction } from "../../../../confirm";
import { formatList } from "../../../../format";
import { useTranslation } from "../../../../i18n";
import { reasonOf, withReason } from "../../../../refusal";
import { showToast } from "../../../../ui";
import { ChangeMark } from "../ChangeMark";
import { FileRow } from "../FileRow";
import { PickProject } from "../PickProject";
import { useAgentDraft } from "./agent-draft";
import {
	canPush,
	commit,
	commitMessage,
	discardPaths,
	type GitFile,
	type GitRepo,
	type GitStep,
	gitPulls,
	gitRepos,
	gitVersions,
	hasStaged,
	needsForce,
	nextStep,
	push,
	rebase,
	refreshPull,
	refreshStatus,
	removeWorktree,
	stagePaths,
} from "./api";
import { GitDiffView } from "./GitDiffView";
import { PullRequestPanel } from "./PullRequestPanel";
import { Section } from "./Section";

interface Selection {
	path: string;
	staged: boolean;
}

interface FileListProps {
	sessionKey: string;
	files: GitFile[];
	staged: boolean;
	selected: Selection | null;
	onSelect: (selection: Selection) => void;
}

function FileList({ sessionKey, files, staged, selected, onSelect }: FileListProps) {
	const { t } = useTranslation("git");
	if (files.length === 0) return null;
	const list = staged ? "staged" : "unstaged";
	/** The same button of the next file takes the focus once this one has left the list, else the first file. */
	const focusNextFile = (act: "move" | "discard", file?: GitFile) => {
		const index = file ? files.indexOf(file) : -1;
		const next = file && (files[index + 1] ?? files[index - 1]);
		focusNext(
			`.git-view [data-list="${list}"] [data-act="${act}"][data-path="${CSS.escape(next?.path ?? "")}"]`,
			".git-view .side-file",
		);
	};
	const move = (paths: string[], file?: GitFile) => {
		focusNextFile("move", file);
		void stagePaths(sessionKey, paths, staged).catch((cause: unknown) =>
			showToast(withReason(t(staged ? "unstageFailed" : "stageFailed"), cause), "error"),
		);
	};
	const discard = async (file: GitFile) => {
		const yes = await confirmAction({
			title: t(file.untracked ? "discardNewConfirm" : "discardConfirm", { path: file.path }),
			text: t(file.untracked ? "discardNewConfirmText" : "discardConfirmText"),
			confirmLabel: t(file.untracked ? "deleteFile" : "discard"),
			tone: "danger",
		});
		if (!yes) return;
		try {
			focusNextFile("discard", file);
			await discardPaths(sessionKey, [file.path]);
			showToast(t(file.untracked ? "deleted" : "discarded", { path: file.path }), "success");
		} catch (cause) {
			showToast(withReason(t(file.untracked ? "deleteFailed" : "discardFailed", { path: file.path }), cause), "error");
		}
	};
	return (
		<Section
			title={staged ? t("stagedChanges") : t("unstagedChanges")}
			count={files.length}
			action={
				<Button variant="ghost" size="sm" onClick={() => move(files.map((file) => file.path))}>
					{staged ? t("unstageAll") : t("stageAll")}
				</Button>
			}
		>
			<ul className="side-changes" data-list={list}>
				{files.map((file) => {
					const change = staged ? file.staged : file.unstaged;
					const mark = file.untracked ? "untracked" : change;
					const isSelected = selected?.path === file.path && selected.staged === staged;
					return (
						<li key={file.path}>
							<FileRow
								selected={isSelected}
								aria-pressed={isSelected}
								title={file.origPath ? t("renamedFrom", { path: file.origPath }) : undefined}
								onClick={() => onSelect({ path: file.path, staged })}
								actions={
									<>
										{staged ? null : (
											<IconButton
												icon={file.untracked ? "trash" : "rewind"}
												tone="danger"
												label={t(file.untracked ? "deletePath" : "discardFile", { path: file.path })}
												data-act="discard"
												data-path={file.path}
												onClick={() => void discard(file)}
											/>
										)}
										<IconButton
											icon={staged ? "minus" : "plus"}
											label={t(staged ? "unstageFile" : "stageFile", { path: file.path })}
											data-act="move"
											data-path={file.path}
											onClick={() => move([file.path], file)}
										/>
									</>
								}
							>
								{mark ? <ChangeMark change={mark} /> : null}
								<PathText path={file.path} />
							</FileRow>
						</li>
					);
				})}
			</ul>
		</Section>
	);
}

interface StepProps {
	sessionKey: string;
	repo: GitRepo;
	step: GitStep | null;
}

interface Failure {
	what: string;
	cause: unknown;
}

/** A hook or a remote can answer with dozens of lines: only a short answer is said at once. */
function FailureNotice({ failure, onDismiss }: { failure: Failure | null; onDismiss: () => void }) {
	if (!failure) return null;
	const reason = reasonOf(failure.cause).trim();
	const isLong = reason.includes("\n");
	return (
		<Notice
			tone="error"
			className="side-pane__notice"
			title={isLong ? failure.what : withReason(failure.what, failure.cause)}
			details={isLong ? reason : undefined}
			onDismiss={onDismiss}
		/>
	);
}

function CommitBox({ sessionKey, repo, step }: StepProps) {
	const { t } = useTranslation("git");
	const [message, setMessage] = useState("");
	const [committing, setCommitting] = useState(false);
	const [failure, setFailure] = useState<Failure | null>(null);
	const draft = useAgentDraft({
		sessionKey,
		kind: "commit",
		written: message,
		onUse: (text) => setMessage(commitMessage(text)),
	});
	const busy = committing || draft.busy;
	const nothingStaged = hasStaged(repo) ? undefined : t("stageFirst");
	const notReady = nothingStaged ?? (message.trim() ? undefined : t("messageFirst"));

	const submit = async () => {
		setCommitting(true);
		setFailure(null);
		try {
			const done = await commit(sessionKey, message);
			showToast(t("committed", { sha: done.sha.slice(0, 7) }), "success");
			setMessage("");
			draft.withdraw();
			// The form goes away with the last file: the push comes next.
			focusNext(".git-view [data-push]");
		} catch (cause) {
			setFailure({ what: t("commitFailed"), cause });
		} finally {
			setCommitting(false);
		}
	};

	// The message being written stays for the next change.
	if (repo.files.length === 0) return null;
	return (
		<form
			className="side-section"
			aria-label={t("commit")}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<TextAreaField
				label={t("commitMessage")}
				mono
				rows={3}
				value={message}
				onInput={setMessage}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !notReady && !busy) void submit();
				}}
			/>
			{draft.offer}
			<div className="side-section__actions">
				<Button
					size="sm"
					className="mr-auto"
					busy={draft.busy}
					disabled={committing}
					disabledReason={nothingStaged}
					onClick={() => void draft.ask()}
				>
					{draft.busy ? t("drafting") : t("draftWithAgent")}
				</Button>
				<Button
					type="submit"
					size="sm"
					variant={step === "commit" ? "primary" : "neutral"}
					busy={committing}
					disabled={draft.busy}
					disabledReason={notReady}
				>
					{t("commit")}
				</Button>
			</div>
			<FailureNotice failure={failure} onDismiss={() => setFailure(null)} />
		</form>
	);
}

function syncText(repo: GitRepo, t: (key: string, vars?: { count: number }) => string): string {
	if (!repo.upstream) return t("notPushed");
	const parts = [
		repo.ahead > 0 ? t("ahead", { count: repo.ahead }) : null,
		repo.behind > 0 ? t("behind", { count: repo.behind }) : null,
	].filter(Boolean);
	return parts.join(" · ") || t("upToDate");
}

function BranchBar({ sessionKey, repo, step }: StepProps) {
	const { t } = useTranslation("git");
	const [busy, setBusy] = useState<"push" | "rebase" | "remove" | null>(null);
	const [pushFailure, setPushFailure] = useState<Failure | null>(null);
	const force = needsForce(repo);

	const failed = {
		push: t("pushFailed", { branch: repo.branch }),
		rebase: t("rebaseFailed", { base: repo.base }),
		remove: t("worktreeFailed"),
	};

	const run = async (name: "push" | "rebase" | "remove", action: () => Promise<void>) => {
		setBusy(name);
		try {
			await action();
		} catch (cause) {
			if (name === "push") setPushFailure({ what: failed.push, cause });
			else showToast(withReason(failed[name], cause), "error");
		} finally {
			setBusy(null);
		}
	};

	const doPush = () =>
		run("push", async () => {
			if (force) {
				const yes = await confirmAction({
					title: t("confirmForcePush", { branch: repo.branch }),
					text: t("confirmForcePushText", { branch: repo.branch }),
					confirmLabel: t("forcePush"),
					tone: "danger",
				});
				if (!yes) return;
			}
			setPushFailure(null);
			const done = await push(sessionKey, force);
			showToast(t("pushed", { branch: done.branch }), "success");
		});

	const doRebase = () =>
		run("rebase", async () => {
			const outcome = await rebase(sessionKey);
			if (outcome.kind === "rebased") showToast(t("rebased", { onto: outcome.onto }), "success");
			else showToast(t("rebaseConflicts", { onto: outcome.onto, files: formatList(outcome.files) }), "error");
		});

	const doRemove = (deleteBranch: boolean) =>
		run("remove", async () => {
			const dirty = repo.files.some((file) => !file.untracked);
			const action = deleteBranch ? "confirmDiscardWorktree" : "confirmArchiveWorktree";
			const yes = await confirmAction({
				title: t(action, { branch: repo.branch }),
				text: (
					<>
						<p>{t(`${action}Text`, { branch: repo.branch })}</p>
						{dirty ? <p>{t("dirtyWarning")}</p> : null}
					</>
				),
				confirmLabel: t(deleteBranch ? "discardLabel" : "removeLabel"),
				tone: "danger",
			});
			if (!yes) return;
			await removeWorktree(sessionKey, deleteBranch, dirty);
			showToast(deleteBranch ? t("worktreeDiscarded") : t("worktreeArchived"), "success");
		});

	const worktreeMenu = (): MenuSpec => ({
		label: repo.branch ?? t("detached"),
		items: [
			{ id: "archive", label: t("archiveWorktree"), icon: "archive", onSelect: () => void doRemove(false) },
			{
				id: "discard",
				label: t("discardWorktree"),
				icon: "trash",
				danger: true,
				onSelect: () => void doRemove(true),
			},
		],
	});

	const blocked = repo.shared ? t("sharedBranch") : repo.branch ? undefined : t("detachedHint");
	const noRebase = blocked ?? (repo.branch === repo.base ? t("onBase") : undefined);
	const noPush = blocked ?? (repo.hasOrigin ? (canPush(repo) ? undefined : t("nothingToPush")) : t("noOrigin"));
	const waits = (name: "push" | "rebase") => busy !== null && busy !== name;

	return (
		<div className="git-branch">
			<div className="git-branch__state">
				<span
					className="git-branch__name"
					{...tipAttributes(repo.branch ? `${repo.branch} \u00b7 ${repo.root}` : repo.root)}
				>
					<Icon name="branch" size="sm" />
					<span className="truncate">{repo.branch || t("detached")}</span>
				</span>
				{repo.worktree ? (
					<Badge size="sm" outline>
						{t("worktree")}
					</Badge>
				) : null}
				<span className="git-branch__sync" {...tipAttributes(repo.upstream ?? undefined)}>
					{syncText(repo, t)}
				</span>
			</div>
			<div className="side-section__actions">
				<Button
					size="sm"
					busy={busy === "rebase"}
					disabled={waits("rebase")}
					disabledReason={noRebase}
					onClick={() => void doRebase()}
				>
					{t("rebaseOn", { base: repo.base })}
				</Button>
				<Button
					data-push
					variant={step === "push" ? "primary" : "neutral"}
					size="sm"
					busy={busy === "push"}
					disabled={waits("push")}
					disabledReason={noPush}
					onClick={() => void doPush()}
				>
					{force ? t("forcePush") : t("push")}
				</Button>
				{repo.worktree ? <MenuButton getMenu={worktreeMenu} label={t("branchMenu")} /> : null}
			</div>
			<FailureNotice failure={pushFailure} onDismiss={() => setPushFailure(null)} />
		</div>
	);
}

/** The repository of the session, read again when the view comes on screen. */
export function useRepository(sessionKey: string, visible: boolean) {
	const { t } = useTranslation("git");
	const repo = gitRepos.value[sessionKey];
	const [error, setError] = useState<string | null>(null);

	const refresh = async (withPull = false) => {
		try {
			const read = await refreshStatus(sessionKey);
			setError(null);
			if (withPull && read?.branch) await refreshPull(sessionKey).catch(() => undefined);
		} catch (cause) {
			setError(withReason(t("loadFailed"), cause));
		}
	};

	useEffect(() => {
		if (visible) void refresh();
	}, [sessionKey, visible]);

	return { repo, error, refresh };
}

interface GitViewProps {
	sessionKey: string;
	repository: ReturnType<typeof useRepository>;
}

export function GitView({ sessionKey, repository }: GitViewProps) {
	const { t } = useTranslation("git");
	const { repo, error, refresh } = repository;
	const [selected, setSelected] = useState<Selection | null>(null);

	useEffect(() => setSelected(null), [sessionKey]);

	const failure = error ? (
		<RetryNotice compact className="side-pane__notice" onRetry={() => void refresh(true)}>
			{error}
		</RetryNotice>
	) : null;
	if (!repo)
		return (
			<div className="git-view" data-testid="git-view">
				{failure ??
					(repo === undefined ? (
						<Loading block />
					) : (
						<EmptyState icon="branch" title={t("noRepository")} action={<PickProject />}>
							{t("noRepositoryHint")}
						</EmptyState>
					))}
			</div>
		);

	const staged = repo.files.filter((file) => file.staged !== null);
	const unstaged = repo.files.filter((file) => file.unstaged !== null || file.untracked);
	const stillThere = selected && (selected.staged ? staged : unstaged).some((file) => file.path === selected.path);
	const steps = { sessionKey, repo, step: nextStep(repo, gitPulls.value[sessionKey]) };

	return (
		<div className="git-view" data-testid="git-view">
			{failure}
			<BranchBar {...steps} />
			{repo.shared ? (
				<Notice className="side-pane__notice" tone="neutral" compact>
					{t("sharedBranch")}
				</Notice>
			) : null}
			{repo.files.length === 0 ? <EmptyState compact title={t("clean")} /> : null}
			<FileList sessionKey={sessionKey} files={staged} staged selected={selected} onSelect={setSelected} />
			<FileList sessionKey={sessionKey} files={unstaged} staged={false} selected={selected} onSelect={setSelected} />
			{selected && stillThere ? (
				<GitDiffView
					key={`${selected.staged}:${selected.path}`}
					sessionKey={sessionKey}
					path={selected.path}
					staged={selected.staged}
					version={gitVersions.value[sessionKey] ?? 0}
				/>
			) : null}
			<CommitBox {...steps} />
			<PullRequestPanel {...steps} />
		</div>
	);
}
