// ── Read-only file viewer: code, rendered documents and media ─

import { useEffect, useState } from "preact/hooks";
import { type CodeToken, highlightToTokens } from "../../../../code-highlight";
import { useTranslation } from "../../../../i18n";
import { Markdown } from "../../../../markdown/MarkdownView";
import { rawDownloadUrl, rawUrl } from "../../../../model-viewer/formats";
import { ModelViewer } from "../../../../model-viewer/ModelViewer";
import { type FileContent, readFile } from "./api";
import { isMediaKind, type PreviewKind, previewKind } from "./preview";

/** Where the bytes come from: the session workspace, or a URL of the app. */
export type ViewerSource =
	| { kind: "workspace"; sessionKey: string; path: string }
	| { kind: "url"; url: string; name: string; mimeType?: string };

interface FileViewerProps {
	source: ViewerSource;
	language: string;
	onClose: () => void;
	onOpenDiff?: () => void;
	/** Show the file in the 3D viewer. */
	model?: boolean;
}

/** Above this many lines, colors would cost more than they help. */
const HIGHLIGHT_MAX_LINES = 5_000;
/** Largest document fetched by URL and shown as text. */
const URL_TEXT_MAX_BYTES = 2 * 1024 * 1024;

type Media = { url: string } | null;

function titleOf(source: ViewerSource): string {
	return source.kind === "workspace" ? source.path : source.name;
}

function kindOf(source: ViewerSource): PreviewKind | null {
	if (source.kind === "workspace") return previewKind(source.path) ?? "text";
	return previewKind(source.name, source.mimeType);
}

const MEDIA_TYPES: Record<string, string> = { pdf: "application/pdf" };

async function loadMedia(source: ViewerSource, kind: PreviewKind): Promise<string> {
	const url = source.kind === "workspace" ? rawUrl(source.sessionKey, source.path) : source.url;
	const response = await fetch(url, { credentials: "same-origin" });
	if (!response.ok) throw new Error((await response.text()) || response.statusText);
	const bytes = await response.arrayBuffer();
	// The type is set here, not taken from the server, so a PDF frame can
	// only ever hold the PDF viewer.
	const type = MEDIA_TYPES[kind] ?? response.headers.get("content-type") ?? "";
	return URL.createObjectURL(new Blob([bytes], { type }));
}

async function loadText(source: ViewerSource): Promise<FileContent> {
	if (source.kind === "workspace") return readFile(source.sessionKey, source.path);
	const response = await fetch(source.url, { credentials: "same-origin" });
	if (!response.ok) throw new Error(response.statusText);
	const blob = await response.blob();
	if (blob.size > URL_TEXT_MAX_BYTES) return { kind: "tooLarge", path: source.name, sizeBytes: blob.size };
	return { kind: "text", path: source.name, text: await blob.text(), sizeBytes: blob.size };
}

export function FileViewer({ source, language, onClose, onOpenDiff, model }: FileViewerProps) {
	const { t } = useTranslation("panes");
	const kind = model ? null : kindOf(source);
	const rendered = kind === "markdown" || kind === "html";
	const [content, setContent] = useState<FileContent | null>(null);
	const [media, setMedia] = useState<Media>(null);
	const [error, setError] = useState<string | null>(null);
	const [tokens, setTokens] = useState<CodeToken[][] | null>(null);
	const [showSource, setShowSource] = useState(false);

	useEffect(() => {
		if (model || !kind) return;
		let cancelled = false;
		let objectUrl: string | null = null;
		const fail = (reason: Error) => {
			if (!cancelled) setError(reason.message);
		};
		if (isMediaKind(kind)) {
			loadMedia(source, kind)
				.then((url) => {
					objectUrl = url;
					if (cancelled) URL.revokeObjectURL(url);
					else setMedia({ url });
				})
				.catch(fail);
		} else {
			loadText(source)
				.then((result) => {
					if (cancelled) return;
					setContent(result);
					if (result.kind !== "text" || !language) return;
					if (result.text.split("\n").length > HIGHLIGHT_MAX_LINES) return;
					void highlightToTokens(result.text, language).then((highlighted) => {
						if (!cancelled) setTokens(highlighted);
					});
				})
				.catch(fail);
		}
		return () => {
			cancelled = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	}, []);

	const title = titleOf(source);
	const name = title.split("/").pop() ?? title;
	const text = content?.kind === "text" ? content.text : null;
	const lines = text === null ? [] : text.replace(/\n$/, "").split("\n");
	const showCode = text !== null && (!rendered || showSource);

	return (
		<section className="side-viewer" aria-label={t("fileViewer", { name })} data-testid="file-viewer">
			<header className="side-viewer__head">
				<span className="truncate" title={title}>
					{title}
				</span>
				<span className="an-grow" />
				{rendered && text !== null ? (
					<button
						type="button"
						className="an-btn an-btn--ghost an-btn--sm"
						aria-pressed={showSource}
						onClick={() => setShowSource(!showSource)}
					>
						{showSource ? t("showPreview") : t("showSource")}
					</button>
				) : null}
				{onOpenDiff ? (
					<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={onOpenDiff}>
						<span className="an-i an-i-diff an-i--sm" aria-hidden="true" />
						{t("openDiff")}
					</button>
				) : null}
				{
					<a
						className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
						href={source.kind === "url" ? source.url : rawDownloadUrl(source.sessionKey, source.path)}
						download={name}
						title={t("downloadFile")}
					>
						<span className="an-i an-i-download an-i--sm" aria-hidden="true" />
						<span className="sr-only">{t("downloadFile")}</span>
					</a>
				}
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
			{model && source.kind === "workspace" ? <ModelViewer sessionKey={source.sessionKey} path={source.path} /> : null}
			{model || kind ? null : <p className="side-pane__notice">{t("cannotPreview")}</p>}
			{error ? (
				<p className="side-pane__notice" role="alert">
					{error}
				</p>
			) : null}
			{media && kind === "image" ? (
				<div className="side-preview side-preview--image">
					<img src={media.url} alt={name} />
				</div>
			) : null}
			{media && kind === "pdf" ? (
				<iframe className="side-preview side-preview--frame" src={media.url} title={name} />
			) : null}
			{media && kind === "video" ? (
				<div className="side-preview side-preview--media">
					{/* biome-ignore lint/a11y/useMediaCaption: files from the workspace carry no captions */}
					<video src={media.url} controls />
				</div>
			) : null}
			{media && kind === "audio" ? (
				<div className="side-preview side-preview--media">
					{/* biome-ignore lint/a11y/useMediaCaption: files from the workspace carry no captions */}
					<audio src={media.url} controls />
				</div>
			) : null}
			{content?.kind === "binary" ? <p className="side-pane__notice">{t("binaryFile")}</p> : null}
			{content?.kind === "tooLarge" ? <p className="side-pane__notice">{t("largeFile")}</p> : null}
			{text !== null && kind === "markdown" && !showSource ? (
				<div className="side-preview side-preview--document msg assistant">
					<Markdown text={text} />
				</div>
			) : null}
			{text !== null && kind === "html" && !showSource ? (
				// No sandbox permissions: the page cannot run scripts, reach the
				// app's origin, submit forms or navigate the app.
				<iframe className="side-preview side-preview--frame" sandbox="" srcDoc={text} title={name} />
			) : null}
			{showCode ? (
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
