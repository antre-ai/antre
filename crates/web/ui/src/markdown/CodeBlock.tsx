// ── Fenced code blocks ──────────────────────────────────────
//
// Language badge, copy button, syntax colors once the block is complete,
// a diagram for mermaid fences and an artifact card for HTML and SVG.

import { useEffect, useState } from "preact/hooks";
import { type CodeToken, highlightToTokens } from "../code-highlight";
import { useTranslation } from "../i18n";
import { isPreviewable, SnippetBlock } from "../pages/chat/canvas/artifact-blocks";
import { copyToClipboard } from "../ui";
import { useMermaid } from "./RichNodes";

const COPIED_RESET_MS = 1500;

function CopyButton({ text }: { text: string }) {
	const { t } = useTranslation("chat");
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<button
			type="button"
			className={`code-copy-btn ${copied ? "copied" : ""}`}
			aria-label={t("code.copyLabel")}
			title={t("code.copyLabel")}
			onClick={(e) => {
				// The document-level handler serves HTML-string markdown elsewhere.
				e.stopPropagation();
				void copyToClipboard(text, "", t("menu.copyFailed")).then((ok) => setCopied(ok));
			}}
		>
			{copied ? t("code.copied") : t("code.copy")}
		</button>
	);
}

function HighlightedLines({ lines }: { lines: CodeToken[][] }) {
	return (
		<>
			{lines.map((line, index) => (
				// Lines never reorder; the index is their identity.
				// biome-ignore lint/suspicious/noArrayIndexKey: see above.
				<span key={index}>
					{line.map((token, tokenIndex) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: tokens of a line never reorder.
						<span key={tokenIndex} style={token.style}>
							{token.content}
						</span>
					))}
					{index < lines.length - 1 ? "\n" : null}
				</span>
			))}
		</>
	);
}

interface CodeBlockProps {
	text: string;
	lang: string;
	/** Still streaming: no colors or diagram yet, they would redo on every delta. */
	open: boolean;
}

export function CodeBlock({ text, lang, open }: CodeBlockProps) {
	const language = lang.trim().split(/\s+/)[0] ?? "";
	const [lines, setLines] = useState<CodeToken[][] | null>(null);
	const isMermaid = language === "mermaid";
	const { figureRef, rendered } = useMermaid(text, isMermaid && !open);

	useEffect(() => {
		setLines(null);
		if (open || !language || isMermaid) return;
		let cancelled = false;
		void highlightToTokens(text, language).then((result) => {
			if (!cancelled) setLines(result);
		});
		return () => {
			cancelled = true;
		};
	}, [text, language, open]);

	return (
		<>
			{isMermaid ? <figure ref={figureRef} className={`mermaid-diagram ${rendered ? "" : "hidden"}`} /> : null}
			<pre className={`code-block ${isMermaid && rendered ? "mermaid-source" : ""}`}>
				<div className="code-block-tools">
					{language ? <span className="code-lang-badge">{language}</span> : null}
					<CopyButton text={text} />
				</div>
				<code data-lang={language || undefined} className={lines ? "shiki" : undefined}>
					{lines ? <HighlightedLines lines={lines} /> : text}
				</code>
			</pre>
			{!open && isPreviewable(language) ? <SnippetBlock lang={language} code={text} /> : null}
		</>
	);
}
