// ── Read-only file viewer: code, rendered documents and media ─

import { useEffect, useRef, useState } from "preact/hooks";
import { type CodeToken, highlightToTokens } from "../../../../code-highlight";
import { Button } from "../../../../components/ui/Button";
import { classNames } from "../../../../components/ui/class-names";
import { RetryNotice } from "../../../../components/ui/Failures";
import { useNarrow } from "../../../../components/ui/hooks";
import { IconButton, IconLink } from "../../../../components/ui/IconButton";
import { PathText } from "../../../../components/ui/PathText";
import { Prose } from "../../../../components/ui/Prose";
import { Segmented } from "../../../../components/ui/Segmented";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { useTranslation } from "../../../../i18n";
import { Markdown } from "../../../../markdown/MarkdownView";
import { rawDownloadUrl, rawUrl } from "../../../../model-viewer/formats";
import { ModelViewer } from "../../../../model-viewer/ModelViewer";
import { fetchOrThrow, reasonOf } from "../../../../refusal";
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

/** Under this width, the buttons of the file go under its name. */
const ROOM_FOR_TOOLS = 460;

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
	const response = await fetchOrThrow(url, { credentials: "same-origin" });
	const bytes = await response.arrayBuffer();
	// The type is set here, not taken from the server, so a PDF frame can
	// only ever hold the PDF viewer.
	const type = MEDIA_TYPES[kind] ?? response.headers.get("content-type") ?? "";
	return URL.createObjectURL(new Blob([bytes], { type }));
}

async function loadText(source: ViewerSource): Promise<FileContent> {
	if (source.kind === "workspace") return readFile(source.sessionKey, source.path);
	const response = await fetchOrThrow(source.url, { credentials: "same-origin" });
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
	const view = useRef<HTMLElement>(null);
	const isNarrow = useNarrow(view, ROOM_FOR_TOOLS);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		if (model || !kind) return;
		let cancelled = false;
		let objectUrl: string | null = null;
		const fail = (reason: Error) => {
			if (!cancelled) setError(reasonOf(reason));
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
	}, [attempt]);

	const retry = () => {
		setError(null);
		setAttempt(attempt + 1);
	};

	const title = titleOf(source);
	const name = title.split("/").pop() ?? title;
	const text = content?.kind === "text" ? content.text : null;
	const lines = text === null ? [] : text.replace(/\n$/, "").split("\n");
	const showCode = text !== null && (!rendered || showSource);
	const isLoading = !(model || error || content || media) && kind !== null;

	const hasTools = rendered || Boolean(onOpenDiff);
	const tools = (
		<>
			{rendered && text !== null ? (
				<Segmented
					size="sm"
					label={t("showAs")}
					value={showSource ? "source" : "preview"}
					onChange={(next) => setShowSource(next === "source")}
					options={[
						{ value: "preview", label: t("showPreview") },
						{ value: "source", label: t("showSource") },
					]}
				/>
			) : null}
			{onOpenDiff ? (
				<Button size="sm" variant="ghost" icon="diff" onClick={onOpenDiff}>
					{t("openDiff")}
				</Button>
			) : null}
		</>
	);

	return (
		<section ref={view} className="side-viewer" aria-label={t("fileViewer", { name })} data-testid="file-viewer">
			<header className="side-viewer__head">
				<PathText path={title} className="side-viewer__name" />
				{isNarrow ? null : tools}
				<IconLink
					icon="download"
					label={t("downloadFile")}
					href={source.kind === "url" ? source.url : rawDownloadUrl(source.sessionKey, source.path)}
					download={name}
				/>
				<IconButton icon="x" label={t("closeFile")} onClick={onClose} />
				{isNarrow && hasTools ? <div className="side-viewer__tools">{tools}</div> : null}
			</header>
			{model && source.kind === "workspace" ? <ModelViewer sessionKey={source.sessionKey} path={source.path} /> : null}
			{model || kind ? null : <EmptyState icon="file" title={t("cannotPreview")} />}
			{isLoading ? <Loading block /> : null}
			{error ? (
				<RetryNotice compact className="side-pane__notice" onRetry={retry}>
					{error}
				</RetryNotice>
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
			{content?.kind === "binary" ? <EmptyState icon="file" title={t("binaryFile")} /> : null}
			{content?.kind === "tooLarge" ? <EmptyState icon="file" title={t("largeFile")} /> : null}
			{text !== null && kind === "markdown" && !showSource ? (
				<div className="side-preview side-preview--document">
					<Prose size="sm">
						<Markdown text={text} />
					</Prose>
				</div>
			) : null}
			{text !== null && kind === "html" && !showSource ? (
				// No sandbox permissions: the page cannot run scripts, reach the
				// app's origin, submit forms or navigate the app.
				<iframe className="side-preview side-preview--frame" sandbox="" srcDoc={text} title={name} />
			) : null}
			{showCode ? (
				<pre className="side-code" data-testid="file-source">
					<code>
						{lines.map((line, index) => (
							<span key={index} className="side-code__line">
								<span className="side-code__number" aria-hidden="true">
									{index + 1}
								</span>
								<span className={classNames("side-code__text", tokens && "shiki")}>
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
