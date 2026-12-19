// ── HTML and SVG code blocks in replies ─────────────────────
//
// Each closed ```html / ```svg block gets a card under it: open the snippet
// in the pane, or preview it right there. Both stage the snippet on the
// render origin and show it in the shared sandboxed frame.

import { useComputed } from "@preact/signals";
import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { SnippetCard } from "./ArtifactCard";
import { stageFrame } from "./api";
import { listedTitle } from "./artifacts";
import { parseFrameMessage, withHostHash } from "./bridge";
import { SandboxFrame } from "./SandboxFrame";
import { normalizedSnippet, PREVIEWABLE_LANGS, snippetDocument, snippetKey, snippetTitle } from "./snippets";

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 1200;

function ArtifactFrame({ url, title }: { url: string; title: string }) {
	const { t } = useTranslation("canvas");
	const [height, setHeight] = useState(320);
	return (
		<SandboxFrame
			src={withHostHash(url)}
			title={t("frameTitle", { title })}
			className="inline-frame"
			style={{ height: `${height}px` }}
			lazy={true}
			testId="artifact-frame"
			onMessage={(event) => {
				const message = parseFrameMessage(event.data);
				if (message?.type === "resize") {
					setHeight(Math.min(Math.max(Math.ceil(message.height), MIN_HEIGHT), MAX_HEIGHT));
				}
			}}
		/>
	);
}

export function isPreviewable(lang: string | undefined): boolean {
	return PREVIEWABLE_LANGS.has((lang ?? "").toLowerCase());
}

/** The card under a closed HTML/SVG code block. */
export function SnippetBlock({ lang, code }: { lang: string; code: string }) {
	const { t } = useTranslation("canvas");
	const [url, setUrl] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const snippet = normalizedSnippet(lang, code);
	const key = snippetKey(snippet);
	const listed = useComputed(() => listedTitle(key));
	const toggleInline = async () => {
		if (url) {
			setUrl(null);
			return;
		}
		setBusy(true);
		try {
			setUrl((await stageFrame("artifact", snippetDocument(snippet))).url);
			setError(null);
		} catch (stageError) {
			setError(stageError instanceof Error ? stageError.message : String(stageError));
		} finally {
			setBusy(false);
		}
	};
	const title = snippetTitle(snippet) || listed.value || t(snippet.lang === "svg" ? "svgKind" : "htmlKind");
	return (
		<div className="artifact-block" data-artifact-block={key}>
			<SnippetCard
				snippetKey={key}
				sessionKey={activeSessionKey.value}
				title={title}
				lang={snippet.lang}
				code={snippet.code}
				actions={
					<Button
						variant="ghost"
						size="sm"
						aria-expanded={url !== null}
						busy={busy}
						onClick={() => void toggleInline()}
					>
						{t(url ? "artifactHide" : "artifactPreview")}
					</Button>
				}
			/>
			{error ? (
				<Notice tone="error" compact>
					{error}
				</Notice>
			) : null}
			{url ? <ArtifactFrame url={url} title={title} /> : null}
		</div>
	);
}
