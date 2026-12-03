// ── Read-only file viewer with syntax highlighting ──────────

import { useEffect, useState } from "preact/hooks";
import { type CodeToken, highlightToTokens } from "../../../../code-highlight";
import { useTranslation } from "../../../../i18n";
import { ModelViewer } from "../../../../model-viewer/ModelViewer";
import type { FileContent } from "./api";

interface FileViewerProps {
	path: string;
	language: string;
	load: () => Promise<FileContent>;
	onClose: () => void;
	onOpenDiff?: () => void;
	/** Session of a 3D model to show in the 3D viewer instead of as text. */
	modelSessionKey?: string;
}

/** Above this many lines, colors would cost more than they help. */
const HIGHLIGHT_MAX_LINES = 5_000;

export function FileViewer({ path, language, load, onClose, onOpenDiff, modelSessionKey }: FileViewerProps) {
	const { t } = useTranslation("panes");
	const [content, setContent] = useState<FileContent | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [tokens, setTokens] = useState<CodeToken[][] | null>(null);

	useEffect(() => {
		if (modelSessionKey) return;
		let cancelled = false;
		load()
			.then((result) => {
				if (cancelled) return;
				setContent(result);
				if (result.kind !== "text" || !language) return;
				if (result.text.split("\n").length > HIGHLIGHT_MAX_LINES) return;
				void highlightToTokens(result.text, language).then((highlighted) => {
					if (!cancelled) setTokens(highlighted);
				});
			})
			.catch((reason: Error) => {
				if (!cancelled) setError(reason.message);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const name = path.split("/").pop() ?? path;
	const lines = content?.kind === "text" ? content.text.replace(/\n$/, "").split("\n") : [];

	return (
		<section className="side-viewer" aria-label={t("fileViewer", { name })} data-testid="file-viewer">
			<header className="side-viewer__head">
				<span className="truncate" title={path}>
					{path}
				</span>
				<span className="an-grow" />
				{onOpenDiff ? (
					<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={onOpenDiff}>
						<span className="an-i an-i-diff an-i--sm" aria-hidden="true" />
						{t("openDiff")}
					</button>
				) : null}
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					aria-label={t("closeFile")}
					title={t("closeFile")}
					onClick={onClose}
				>
					<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
				</button>
			</header>
			{modelSessionKey ? <ModelViewer sessionKey={modelSessionKey} path={path} /> : null}
			{error ? (
				<p className="side-pane__notice" role="alert">
					{error}
				</p>
			) : null}
			{content?.kind === "binary" ? <p className="side-pane__notice">{t("binaryFile")}</p> : null}
			{content?.kind === "tooLarge" ? <p className="side-pane__notice">{t("largeFile")}</p> : null}
			{content?.kind === "text" ? (
				<pre className="side-code">
					<code>
						{lines.map((line, index) => (
							<span key={index} className="side-code__line">
								<span className="side-code__number" aria-hidden="true">
									{index + 1}
								</span>
								<span className="side-code__text">
									{tokens?.[index]
										? tokens[index].map((token, tokenIndex) => (
												<span key={tokenIndex} style={token.style}>
													{token.content}
												</span>
											))
										: line || " "}
								</span>
							</span>
						))}
					</code>
				</pre>
			) : null}
		</section>
	);
}
