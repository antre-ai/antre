// ── One file's staged or unstaged diff, staged hunk by hunk ─

import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { RetryNotice } from "../../../../components/ui/Failures";
import { focusNext } from "../../../../components/ui/kept-focus";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { useTranslation } from "../../../../i18n";
import { withReason } from "../../../../refusal";
import { showToast } from "../../../../ui";
import { DiffHunk } from "../DiffHunk";
import { applyHunk, type GitDiff, gitDiff } from "./api";

const hunkAt = (index: number) => `.git-view [data-hunk="${index}"]`;

interface GitDiffViewProps {
	sessionKey: string;
	path: string;
	staged: boolean;
	/** Bumped when the repository changes, to reload the diff. */
	version: number;
}

export function GitDiffView({ sessionKey, path, staged, version }: GitDiffViewProps) {
	const { t } = useTranslation("git");
	const [diff, setDiff] = useState<GitDiff | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [busy, setBusy] = useState<number | null>(null);

	useEffect(() => {
		let cancelled = false;
		setError(null);
		gitDiff(sessionKey, path, staged)
			.then((result) => {
				if (!cancelled) setDiff(result);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(withReason(t("diffFailed"), cause));
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey, path, staged, version, attempt]);

	if (error)
		return (
			<RetryNotice compact className="side-pane__notice" onRetry={() => setAttempt(attempt + 1)}>
				{error}
			</RetryNotice>
		);
	if (!diff) return <Loading className="p-3" />;
	if (diff.kind === "binary") return <EmptyState compact title={t("binaryFile")} />;
	if (diff.kind === "tooLarge") return <EmptyState compact title={t("largeFile")} />;
	if (diff.hunks.length === 0) return <EmptyState compact title={t(diff.emptyFile ? "emptyFile" : "noHunks")} />;

	const act = async (index: number, header: string) => {
		setBusy(index);
		// A hunk goes away once it is staged: the next one takes the focus, or the first file once there is none.
		focusNext(hunkAt(index), hunkAt(index - 1), ".git-view .side-file");
		try {
			await applyHunk(sessionKey, path, index, header, staged ? "unstage" : "stage");
		} catch (cause) {
			showToast(withReason(t(staged ? "unstageFailed" : "stageFailed"), cause), "error");
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="side-diff" data-testid="git-diff">
			{diff.hunks.map((hunk, index) => (
				<DiffHunk
					key={hunk.header}
					title={hunk.header}
					lines={hunk.lines}
					action={
						<Button
							variant="ghost"
							size="sm"
							busy={busy === index}
							disabled={busy !== null && busy !== index}
							aria-label={t(staged ? "unstageHunkAt" : "stageHunkAt", { line: hunk.newStart })}
							data-hunk={index}
							onClick={() => void act(index, hunk.header)}
						>
							{t(staged ? "unstageHunk" : "stageHunk")}
						</Button>
					}
				/>
			))}
		</div>
	);
}
