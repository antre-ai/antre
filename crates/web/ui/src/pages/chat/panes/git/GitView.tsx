// ── Git view of the Changes pane ────────────────────────────
//
// The session branch, its staged and unstaged files, a hunk-by-hunk diff,
// the commit box and the pull request. Push, pull request creation and
// worktree removal only ever run from a click here.

import { useEffect, useState } from "preact/hooks";
import { MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { confirmAction } from "../../../../confirm";
import { useTranslation } from "../../../../i18n";
import { targetValue } from "../../../../typed-events";
import { showToast } from "../../../../ui";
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
	const move = (paths: string[]) =>
		void stagePaths(sessionKey, paths, staged).catch((reason: Error) => showToast(reason.message, "error"));
	const discard = async (file: GitFile) => {
		const yes = await confirmAction({
			title: t(file.untracked ? "discardNewConfirm" : "discardConfirm", { path: file.path }),
			text: t(file.untracked ? "discardNewConfirmText" : "discardConfirmText"),
			confirmLabel: t("discard"),
			tone: "danger",
		});
		if (!yes) return;
		try {
			await discardPaths(sessionKey, [file.path]);
			showToast(t("discarded", { path: file.path }), "success");
		} catch (reason) {
			showToast((reason as Error).message, "error");
		}
	};
	const label = staged ? t("stagedChanges") : t("unstagedChanges");
	return (
		<section className="git-section" aria-label={label}>
			<div className="git-section__bar">
				<h3 className="git-section__title">
					{label} <span className="git-count">{files.length}</span>
				</h3>
				<span className="an-grow" />
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm"
					onClick={() => move(files.map((file) => file.path))}
				>
					{staged ? t("unstageAll") : t("stageAll")}
				</button>
			</div>
			<ul className="side-changes">
				{files.map((file) => {
					const change = staged ? file.staged : file.unstaged;
					const letter = file.untracked ? "U" : change ? CHANGE_LETTERS[change] : "";
					const isSelected = selected?.path === file.path && selected.staged === staged;
					return (
						<li key={file.path} className="git-file">
							<button
								type="button"
								className={`side-changes__row ${isSelected ? "is-selected" : ""}`}
								aria-pressed={isSelected}
								onClick={() => onSelect({ path: file.path, staged })}
							>
								<span
									className={`git-letter git-letter--${file.untracked ? "untracked" : (change ?? "none")}`}
									title={file.untracked ? t("untracked") : change ? t(`change_${change}`) : ""}
								>
									{letter}
								</span>
								<span className="truncate" title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}>
									{file.path}
								</span>
							</button>
							{staged ? null : (
								<button
									type="button"
									className="an-btn an-btn--ghost an-btn--sm an-btn--icon git-file__action"
									aria-label={t("discardFile", { path: file.path })}
									title={t("discardFile", { path: file.path })}
									onClick={() => void discard(file)}
								>
									<span className="an-i an-i--sm an-i-trash" aria-hidden="true" />
								</button>
							)}
							<button
								type="button"
								className="an-btn an-btn--ghost an-btn--sm an-btn--icon git-file__action"
								aria-label={t(staged ? "unstageFile" : "stageFile", { path: file.path })}
								title={t(staged ? "unstageFile" : "stageFile", { path: file.path })}
								onClick={() => move([file.path])}
							>
								<span className={`an-i an-i--sm ${staged ? "an-i-x" : "an-i-plus"}`} aria-hidden="true" />
							</button>
						</li>
					);
				})}
			</ul>
		</section>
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
			className="git-section git-form"
			aria-label={t("commit")}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<textarea
				className="git-input git-input--area"
				aria-label={t("commitMessage")}
				placeholder={t("commitMessage")}
				rows={3}
				value={message}
				onInput={(event) => setMessage(targetValue(event))}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && hasStaged && message.trim()) void submit();
				}}
			/>
			<div className="git-form__row">
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm"
					disabled={busy !== null || !hasStaged}
					onClick={() => void suggest()}
				>
					{busy === "draft" ? t("drafting") : t("draftWithAgent")}
				</button>
				<span className="an-grow" />
				<button
					type="submit"
					className="an-btn an-btn--primary an-btn--sm"
					disabled={busy !== null || !hasStaged || !message.trim()}
				>
					{t("commit")}
				</button>
			</div>
		</form>
	);
}

function BranchBar({ sessionKey, repo }: { sessionKey: string; repo: GitRepo }) {
	const { t } = useTranslation("git");
	const [busy, setBusy] = useState(false);
	const force = needsForce(repo);

	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		try {
			await action();
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(false);
		}
	};

	const doPush = () =>
		run(async () => {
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
		run(async () => {
			const outcome = await rebase(sessionKey);
			if (outcome.kind === "rebased") showToast(t("rebased", { onto: outcome.onto }), "success");
			else showToast(t("rebaseConflicts", { onto: outcome.onto, files: outcome.files.join(", ") }), "error");
		});

	const doRemove = (deleteBranch: boolean) =>
		run(async () => {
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
			{ id: "refresh", label: t("refresh"), icon: "icon-refresh", onSelect: () => void refreshStatus(sessionKey) },
			...(repo.worktree
				? [
						{
							id: "archive",
							label: t("archiveWorktree"),
							icon: "icon-folder",
							separatorBefore: true,
							onSelect: () => void doRemove(false),
						},
						{
							id: "discard",
							label: t("discardWorktree"),
							icon: "icon-trash",
							danger: true,
							onSelect: () => void doRemove(true),
						},
					]
				: []),
		],
	});

	return (
		<div className="git-branch">
			<span className="an-i an-i-branch an-i--sm" aria-hidden="true" />
			<span className="git-branch__name truncate" title={repo.root}>
				{repo.branch ?? t("detached")}
			</span>
			{repo.worktree ? <span className="git-badge">{t("worktree")}</span> : null}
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
			<span className="an-grow" />
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm"
				disabled={busy || !repo.branch || repo.shared || repo.branch === repo.base}
				title={t("rebaseOn", { base: repo.base })}
				onClick={() => void doRebase()}
			>
				{t("rebaseOn", { base: repo.base })}
			</button>
			<button
				type="button"
				className="an-btn an-btn--primary an-btn--sm"
				disabled={busy || !canPush(repo)}
				title={repo.shared ? t("sharedBranch") : repo.hasOrigin ? undefined : t("noOrigin")}
				onClick={() => void doPush()}
			>
				{force ? t("forcePush") : t("push")}
			</button>
			<MenuButton
				bare
				getMenu={menu}
				label={t("branchMenu")}
				className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
			/>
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

	const notice = error ?? (repo === undefined ? t("loading") : repo === null ? t("noRepository") : null);
	if (notice !== null || !repo)
		return (
			<div className="git-view" data-testid="git-view">
				<p className="side-pane__notice" role={error ? "alert" : undefined}>
					{notice}
				</p>
			</div>
		);

	const staged = repo.files.filter((file) => file.staged !== null);
	const unstaged = repo.files.filter((file) => file.unstaged !== null || file.untracked);
	const stillThere = selected && (selected.staged ? staged : unstaged).some((file) => file.path === selected.path);

	return (
		<div className="git-view" data-testid="git-view">
			<BranchBar sessionKey={sessionKey} repo={repo} />
			{repo.shared ? <p className="side-pane__notice">{t("sharedBranch")}</p> : null}
			{repo.files.length === 0 ? <p className="side-pane__notice">{t("clean")}</p> : null}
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
