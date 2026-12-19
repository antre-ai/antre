// ── Fenced code blocks ──────────────────────────────────────
//
// Language badge, copy button, syntax colors once the block is complete and a
// diagram for mermaid fences.

import { useEffect, useState } from "preact/hooks";
import { type CodeToken, highlightToTokens } from "../code-highlight";
import { Button } from "../components/ui/Button";
import type { CodeProps } from "./MarkdownBlocks";
import { useMermaid } from "./RichNodes";

const COPIED_RESET_MS = 1500;

export interface CopyTexts {
	/** Accessible name and tooltip. */
	label: string;
	copy: string;
	copied: string;
}

interface CopyProps {
	copyTexts: CopyTexts;
	/** Resolves to false when the browser refuses. */
	onCopy: (text: string) => Promise<boolean>;
}

/** First word after the fence: "ts" in "ts title=app.ts". */
export function fenceLanguage(lang: string): string {
	return lang.trim().split(/\s+/)[0] ?? "";
}

function CopyButton({ text, copyTexts, onCopy }: CopyProps & { text: string }) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<Button
			variant="ghost"
			size="sm"
			icon={copied ? "check" : "copy"}
			className="code-copy-btn"
			aria-label={copyTexts.label}
			title={copyTexts.label}
			onClick={(event) => {
				// The document-level handler serves HTML-string markdown elsewhere.
				event.stopPropagation();
				void onCopy(text).then((ok) => setCopied(ok));
			}}
		>
			{copied ? copyTexts.copied : copyTexts.copy}
		</Button>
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

export function CodeFence({ text, lang, open, copyTexts, onCopy }: CodeProps & CopyProps) {
	const language = fenceLanguage(lang);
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
			{isMermaid ? <figure ref={figureRef} className="mermaid-diagram" hidden={!rendered} /> : null}
			<pre className={isMermaid ? "code-block mermaid-source" : "code-block"} hidden={isMermaid && rendered}>
				<div className="code-block-tools">
					{language ? <span className="code-lang-badge">{language}</span> : null}
					<CopyButton text={text} copyTexts={copyTexts} onCopy={onCopy} />
				</div>
				<code data-lang={language || undefined} className={lines ? "shiki" : undefined}>
					{lines ? <HighlightedLines lines={lines} /> : text}
				</code>
			</pre>
		</>
	);
}
