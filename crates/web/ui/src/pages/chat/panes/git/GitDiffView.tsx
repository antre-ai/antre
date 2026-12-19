// ── One file's staged or unstaged diff, staged hunk by hunk ─

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { useTranslation } from "../../../../i18n";
import { showToast } from "../../../../ui";
import { DiffHunk } from "../DiffHunk";
import { LoadError } from "../LoadError";
import { applyHunk, type GitDiff, gitDiff } from "./api";
import { holdRowFocus } from "./row-focus";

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
	const view = useRef<HTMLDivElement>(null);
	const left = useRef<number | null>(null);

	useEffect(() => {
		let cancelled = false;
		setError(null);
		gitDiff(sessionKey, path, staged)
			.then((result) => {
				if (!cancelled) setDiff(result);
			})
			.catch((reason: Error) => {
				if (!cancelled) setError(reason.message);
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey, path, staged, version, attempt]);

	// A hunk goes away with the focus once it is staged: the next one takes it.
	useLayoutEffect(() => {
		const place = left.current;
		left.current = null;
		if (place === null || document.activeElement !== document.body) return;
		const buttons = view.current?.querySelectorAll("button") ?? [];
		buttons[Math.min(place, buttons.length - 1)]?.focus();
	}, [diff]);

	if (error) return <LoadError message={error} onRetry={() => setAttempt(attempt + 1)} />;
	if (!diff) return <Loading className="p-3" />;
	if (diff.kind === "binary") return <EmptyState compact title={t("binaryFile")} />;
	if (diff.kind === "tooLarge") return <EmptyState compact title={t("largeFile")} />;
	if (diff.hunks.length === 0) return <EmptyState compact title={t(diff.emptyFile ? "emptyFile" : "noHunks")} />;

	const act = async (button: HTMLElement, index: number, header: string) => {
		const giveFocusBack = holdRowFocus(button);
		left.current = index;
		setBusy(index);
		try {
			await applyHunk(sessionKey, path, index, header, staged ? "unstage" : "stage");
			giveFocusBack();
		} catch (reason) {
			left.current = null;
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(null);
		}
	};

	return (
		<div ref={view} className="side-diff" data-testid="git-diff">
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
							onClick={(event) => void act(event.currentTarget, index, hunk.header)}
						>
							{t(staged ? "unstageHunk" : "stageHunk")}
						</Button>
					}
				/>
			))}
		</div>
	);
}
