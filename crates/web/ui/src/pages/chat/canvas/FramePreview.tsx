// ── A snippet or an MCP App view shown in the pane ──────────

import { useEffect, useState } from "preact/hooks";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { useTranslation } from "../../../i18n";
import { McpAppView } from "../transcript/tools/apps";
import { stageFrame } from "./api";
import { withHostHash } from "./bridge";
import { SandboxFrame } from "./SandboxFrame";
import { snippetDocument } from "./snippets";
import type { FrameSubject } from "./store";
import { viewport } from "./store";
import { VIEWPORT_WIDTHS } from "./types";

function SnippetFrame({ subject }: { subject: Extract<FrameSubject, { kind: "snippet" }> }) {
	const { t } = useTranslation("canvas");
	const [url, setUrl] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let cancelled = false;
		setUrl(null);
		setError(null);
		stageFrame("artifact", snippetDocument(subject))
			.then((link) => {
				if (!cancelled) setUrl(link.url);
			})
			.catch((stageError: unknown) => {
				if (!cancelled) setError(stageError instanceof Error ? stageError.message : String(stageError));
			});
		return () => {
			cancelled = true;
		};
	}, [subject.key]);
	if (error)
		return (
			<Notice tone="error" className="m-3 self-start">
				{error}
			</Notice>
		);
	if (!url) return <Loading block />;
	const width = VIEWPORT_WIDTHS[viewport.value];
	return (
		<SandboxFrame
			src={withHostHash(url)}
			title={t("frameTitle", { title: subject.title })}
			className="canvas-frame"
			style={width ? { width: `${width}px` } : undefined}
			testId="canvas-snippet-frame"
		/>
	);
}

export function FramePreview({ subject }: { subject: FrameSubject }) {
	const { t } = useTranslation("canvas");
	return (
		<div className="canvas-pane__body">
			<div className="an-type-caption text-ink-muted" data-testid="canvas-frame-kind">
				{t(subject.kind === "app" ? "appKind" : subject.lang === "svg" ? "svgKind" : "htmlKind")}
			</div>
			<div className="canvas-stage">
				{subject.kind === "app" ? (
					<McpAppView key={subject.key} item={subject.item} uri={subject.uri} fill={true} />
				) : (
					<SnippetFrame subject={subject} />
				)}
			</div>
		</div>
	);
}
