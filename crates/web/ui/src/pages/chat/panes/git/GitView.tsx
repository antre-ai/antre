// ── Git view of the Changes pane ────────────────────────────
//
// The session branch, its staged and unstaged files, a hunk-by-hunk diff,
// the commit box and the pull request. Push, pull request creation and
// worktree removal only ever run from a click here.

import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { Icon } from "../../../../components/ui/Icon";
import { IconButton } from "../../../../components/ui/IconButton";
import { MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { Notice } from "../../../../components/ui/Notice";
import { PathText } from "../../../../components/ui/PathText";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { TextAreaField } from "../../../../components/ui/Textarea";
import { confirmAction } from "../../../../confirm";
import { useTranslation } from "../../../../i18n";
import { showToast } from "../../../../ui";
import { FileRow } from "../FileRow";
import {
	type Change,
	canPush,
	commit,
	commitMessage,
	discardPaths,
	draftText,
	type GitFile,
	type GitRepo,
	gitRepos,
	gitVersions,
	needsForce,
	push,
	rebase,
	refreshStatus,
	removeWorktree,
	stagePaths,
} from "./api";
import { GitDiffView } from "./GitDiffView";
import { PullRequestPanel } from "./PullRequestPanel";
import { holdRowFocus } from "./row-focus";
import { Section } from "./Section";

const CHANGE_LETTERS: Record<Change, string> = {
	modified: "M",
	added: "A",
	deleted: "D",
	renamed: "R",
	copied: "C",
	typeChanged: "T",
	unmerged: "U",
};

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
	const move = (button: HTMLElement, paths: string[]) => {
		const giveFocusBack = holdRowFocus(button);
		void stagePaths(sessionKey, paths, staged)
			.then(giveFocusBack)
			.catch((reason: Error) => showToast(reason.message, "error"));
	};
	const discard = async (button: HTMLElement, file: GitFile) => {
		const giveFocusBack = holdRowFocus(button);
		const yes = await confirmAction({
			title: t(file.untracked ? "discardNewConfirm" : "discardConfirm", { path: file.path }),
			text: t(file.untracked ? "discardNewConfirmText" : "discardConfirmText"),
			confirmLabel: t("discard"),
			tone: "danger",
		});
		if (!yes) return;
		try {
			await discardPaths(sessionKey, [file.path]);
			giveFocusBack();
			showToast(t("discarded", { path: file.path }), "success");
		} catch (reason) {
			showToast((reason as Error).message, "error");
		}
	};
	return (
		<Section
			title={staged ? t("stagedChanges") : t("unstagedChanges")}
			count={files.length}
			action={
				<Button
					variant="ghost"
					size="sm"
					onClick={(event) =>
						move(
							event.currentTarget,
							files.map((file) => file.path),
						)
					}
				>
					{staged ? t("unstageAll") : t("stageAll")}
				</Button>
			}
		>
			<ul className="side-changes">
				{files.map((file) => {
					const change = staged ? file.staged : file.unstaged;
					const letter = file.untracked ? "U" : change ? CHANGE_LETTERS[change] : "";
					const isSelected = selected?.path === file.path && selected.staged === staged;
					return (
						<li key={file.path} className="git-file">
							<FileRow
								selected={isSelected}
								aria-pressed={isSelected}
								title={file.origPath ? `${file.origPath} → ${file.path}` : undefined}
								onClick={() => onSelect({ path: file.path, staged })}
							>
								<span
									className={`git-letter git-letter--${file.untracked ? "untracked" : (change ?? "none")}`}
									title={file.untracked ? t("untracked") : change ? t(`change_${change}`) : ""}
								>
									{letter}
								</span>
								<PathText path={file.path} />
							</FileRow>
							{staged ? null : (
								<IconButton
									icon="trash"
									tone="danger"
									label={t("discardFile", { path: file.path })}
									onClick={(event) => void discard(event.currentTarget, file)}
								/>
							)}
							<IconButton
								icon={staged ? "minus" : "plus"}
								label={t(staged ? "unstageFile" : "stageFile", { path: file.path })}
								onClick={(event) => move(event.currentTarget, [file.path])}
							/>
						</li>
					);
				})}
			</ul>
		</Section>
	);
}

function CommitBox({ sessionKey, repo }: { sessionKey: string; repo: GitRepo }) {
	const { t } = useTranslation("git");
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState<"draft" | "commit" | null>(null);
	const hasStaged = repo.files.some((file) => file.staged !== null);

	const suggest = async () => {
		setBusy("draft");
		try {
			setMessage(commitMessage(await draftText(sessionKey, "commit")));
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(null);
		}
	};

	const submit = async () => {
		setBusy("commit");
		try {
			const done = await commit(sessionKey, message);
			showToast(t("committed", { sha: done.sha.slice(0, 7) }), "success");
			setMessage("");
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(null);
		}
	};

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
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && hasStaged && message.trim()) void submit();
				}}
			/>
			<div className="side-section__actions">
				<Button
					size="sm"
					className="mr-auto"
					busy={busy === "draft"}
					disabled={busy === "commit" || !hasStaged}
					onClick={() => void suggest()}
				>
					{busy === "draft" ? t("drafting") : t("draftWithAgent")}
				</Button>
				<Button
					type="submit"
					size="sm"
					variant="primary"
					busy={busy === "commit"}
					disabled={busy === "draft" || !hasStaged || !message.trim()}
				>
					{t("commit")}
				</Button>
			</div>
		</form>
	);
}

function BranchBar({ sessionKey, repo }: { sessionKey: string; repo: GitRepo }) {
	const { t } = useTranslation("git");
	const [busy, setBusy] = useState<"push" | "rebase" | "remove" | null>(null);
	const force = needsForce(repo);

	const run = async (name: "push" | "rebase" | "remove", action: () => Promise<void>) => {
		setBusy(name);
		try {
			await action();
		} catch (reason) {
			showToast((reason as Error).message, "error");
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
			const done = await push(sessionKey, force);
			showToast(t("pushed", { branch: done.branch }), "success");
		});

	const doRebase = () =>
		run("rebase", async () => {
			const outcome = await rebase(sessionKey);
			if (outcome.kind === "rebased") showToast(t("rebased", { onto: outcome.onto }), "success");
			else showToast(t("rebaseConflicts", { onto: outcome.onto, files: outcome.files.join(", ") }), "error");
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

	const menu = (): MenuSpec => ({
		label: repo.branch ?? t("detached"),
		items: [
			{ id: "refresh", label: t("refresh"), icon: "refresh", onSelect: () => void refreshStatus(sessionKey) },
			...(repo.worktree
				? [
						{
							id: "archive",
							label: t("archiveWorktree"),
							icon: "archive",
							separatorBefore: true,
							onSelect: () => void doRemove(false),
						},
						{
							id: "discard",
							label: t("discardWorktree"),
							icon: "trash",
							danger: true,
							onSelect: () => void doRemove(true),
						},
					]
				: []),
		],
	});

	const noRebase = repo.shared ? t("sharedBranch") : undefined;
	const noPush = noRebase ?? (repo.hasOrigin ? undefined : t("noOrigin"));
	const waits = (name: "push" | "rebase") => busy !== null && busy !== name;

	return (
		<div className="git-branch">
			<div className="git-branch__state">
				<Icon name="branch" size="sm" />
				<span className="git-branch__name" title={repo.root}>
					{repo.branch ? <PathText path={repo.branch} /> : t("detached")}
				</span>
				{repo.worktree ? (
					<Badge size="sm" outline>
						{t("worktree")}
					</Badge>
				) : null}
				{repo.upstream ? (
					<span
						className="git-branch__sync"
						title={`${repo.upstream} · ${t("aheadBehind", { ahead: repo.ahead, behind: repo.behind })}`}
					>
						↑{repo.ahead} ↓{repo.behind}
					</span>
				) : (
					<span className="git-branch__sync">{t("notPushed")}</span>
				)}
			</div>
			<div className="side-section__actions">
				<Button
					variant="ghost"
					size="sm"
					busy={busy === "rebase"}
					disabled={!noRebase && (waits("rebase") || !repo.branch || repo.branch === repo.base)}
					disabledReason={noRebase}
					onClick={() => void doRebase()}
				>
					{t("rebaseOn", { base: repo.base })}
				</Button>
				<Button
					variant="primary"
					size="sm"
					busy={busy === "push"}
					disabled={!noPush && (waits("push") || !canPush(repo))}
					disabledReason={noPush}
					onClick={() => void doPush()}
				>
					{force ? t("forcePush") : t("push")}
				</Button>
				<MenuButton getMenu={menu} label={t("branchMenu")} />
			</div>
		</div>
	);
}

export function GitView({ sessionKey, visible }: { sessionKey: string; visible: boolean }) {
	const { t } = useTranslation("git");
	const repo = gitRepos.value[sessionKey];
	const [selected, setSelected] = useState<Selection | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!visible) return;
		refreshStatus(sessionKey)
			.then(() => setError(null))
			.catch((reason: Error) => setError(reason.message));
	}, [sessionKey, visible]);

	useEffect(() => setSelected(null), [sessionKey]);

	if (error || !repo)
		return (
			<div className="git-view" data-testid="git-view">
				{error ? (
					<Notice tone="error" compact className="m-3">
						{error}
					</Notice>
				) : repo === undefined ? (
					<Loading block />
				) : (
					<EmptyState icon="branch" title={t("noRepository")}>
						{t("noRepositoryHint")}
					</EmptyState>
				)}
			</div>
		);

	const staged = repo.files.filter((file) => file.staged !== null);
	const unstaged = repo.files.filter((file) => file.unstaged !== null || file.untracked);
	const stillThere = selected && (selected.staged ? staged : unstaged).some((file) => file.path === selected.path);

	return (
		<div className="git-view" data-testid="git-view" tabIndex={-1}>
			<BranchBar sessionKey={sessionKey} repo={repo} />
			{repo.shared ? (
				<Notice tone="neutral" compact className="m-2">
					{t("sharedBranch")}
				</Notice>
			) : null}
			{repo.files.length === 0 ? <EmptyState compact title={t("clean")} /> : null}
			<FileList sessionKey={sessionKey} files={staged} staged selected={selected} onSelect={setSelected} />
			<FileList sessionKey={sessionKey} files={unstaged} staged={false} selected={selected} onSelect={setSelected} />
			{selected && stillThere ? (
				<GitDiffView
					sessionKey={sessionKey}
					path={selected.path}
					staged={selected.staged}
					version={gitVersions.value[sessionKey] ?? 0}
				/>
			) : null}
			<CommitBox sessionKey={sessionKey} repo={repo} />
			<PullRequestPanel sessionKey={sessionKey} repo={repo} />
		</div>
	);
}
