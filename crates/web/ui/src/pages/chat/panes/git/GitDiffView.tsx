// ── One file's staged or unstaged diff, staged hunk by hunk ─

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../../../i18n";
import { showToast } from "../../../../ui";
import { applyHunk, type GitDiff, gitDiff } from "./api";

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
	const [busy, setBusy] = useState(false);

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
	}, [sessionKey, path, staged, version]);

	if (error)
		return (
			<p className="side-pane__notice" role="alert">
				{error}
			</p>
		);
	if (!diff) return null;
	if (diff.kind === "binary") return <p className="side-pane__notice">{t("binaryFile")}</p>;
	if (diff.kind === "tooLarge") return <p className="side-pane__notice">{t("largeFile")}</p>;
	if (diff.hunks.length === 0)
		return <p className="side-pane__notice">{t(diff.emptyFile ? "emptyFile" : "noHunks")}</p>;

	const act = async (index: number, header: string) => {
		setBusy(true);
		try {
			await applyHunk(sessionKey, path, index, header, staged ? "unstage" : "stage");
		} catch (reason) {
			showToast((reason as Error).message, "error");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="side-diff" data-testid="git-diff">
			{diff.hunks.map((hunk, index) => (
				<table key={hunk.header} className="side-diff__hunk">
					<tbody>
						<tr className="side-diff__header">
							<td colSpan={3}>
								<div className="side-diff__hunk-bar">
									<span className="truncate">{hunk.header}</span>
									<button
										type="button"
										className="an-btn an-btn--ghost an-btn--sm"
										disabled={busy}
										aria-label={t(staged ? "unstageHunkAt" : "stageHunkAt", { line: hunk.newStart })}
										onClick={() => void act(index, hunk.header)}
									>
										{t(staged ? "unstageHunk" : "stageHunk")}
									</button>
								</div>
							</td>
						</tr>
						{hunk.lines.map((line) => (
							<tr
								key={`${line.oldLine ?? ""}-${line.newLine ?? ""}`}
								className={`side-diff__line side-diff__line--${line.kind}`}
							>
								<td className="side-diff__number">{line.oldLine ?? ""}</td>
								<td className="side-diff__number">{line.newLine ?? ""}</td>
								<td className="side-diff__text">
									<span aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span>
									{line.text}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			))}
		</div>
	);
}
