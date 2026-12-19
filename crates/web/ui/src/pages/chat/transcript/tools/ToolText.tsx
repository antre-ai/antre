// ── Text a tool call was given or gave ──────────────────────

import type { ComponentChildren } from "preact";
import { parseAnsi } from "../../../../ansi";
import { CopyButton } from "../../../../components/ui/CopyButton";
import { classNames } from "../../../../components/ui/class-names";
import { t } from "../../../../i18n";
import { Segment } from "../../StatusLine";
import { truncateText } from "./shared";

interface ToolTextProps {
	/** What the button copies: the whole text, without the prompt or the cut. */
	copyText: string;
	copyLabel: string;
	"data-testid": string;
	children: ComponentChildren;
}

/** A box of code with its copy button on the first line. */
export function ToolText({ copyText, copyLabel, "data-testid": testId, children }: ToolTextProps) {
	return (
		<div className="tool-text" data-testid={testId}>
			{children}
			<CopyButton iconOnly text={copyText} label={copyLabel} className="tool-text-copy" />
		</div>
	);
}

interface InputBoxProps {
	text: string;
	copyLabel: string;
	/** Shell prompt shown before the text, never copied. */
	prompt?: string;
}

/** What the call was given: a command, a path. */
export function InputBox({ text, copyLabel, prompt }: InputBoxProps) {
	if (!text) return null;
	return (
		<ToolText copyText={text} copyLabel={copyLabel} data-testid="tool-input">
			<code className="tool-text-content">
				{prompt ? <span className="tool-prompt">{`${prompt} `}</span> : null}
				{text}
			</code>
		</ToolText>
	);
}

const ESCAPE_CHAR = "\u001b";

/** Output of a program, with the colours it asked for. */
function TerminalText({ text }: { text: string }) {
	if (!text.includes(ESCAPE_CHAR)) return <>{text}</>;
	// biome-ignore lint/suspicious/noArrayIndexKey: segments are positional.
	return parseAnsi(text).map((segment, index) => <Segment key={index} segment={segment} />);
}

function withoutEscapes(text: string): string {
	if (!text.includes(ESCAPE_CHAR)) return text;
	return parseAnsi(text)
		.map((segment) => segment.text)
		.join("");
}

interface OutputBlockProps {
	text: string;
	/** Error output keeps its own colour. */
	tone?: "warn";
	maxChars?: number;
	copyLabel?: string;
}

/** What the call gave; a long text is cut on screen, not in the copy. */
export function OutputBlock({ text, tone, maxChars = 20_000, copyLabel }: OutputBlockProps) {
	if (!text) return null;
	const shown = truncateText(text, maxChars);
	return (
		<ToolText
			copyText={withoutEscapes(text)}
			copyLabel={copyLabel ?? t("chat:menu.copyOutput")}
			data-testid="tool-output"
		>
			<pre className={classNames("tool-text-content", tone === "warn" && "text-state-warn")}>
				<TerminalText text={shown.text} />
				{shown.truncated ? (
					<span className="text-ink-muted">{`\n${t("chat:tools.moreChars", { count: text.length - maxChars })}`}</span>
				) : null}
			</pre>
		</ToolText>
	);
}

function jsonText(value: unknown): string {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

export function JsonBlock({ value, copyLabel }: { value: unknown; copyLabel?: string }) {
	if (value === undefined || value === null) return null;
	return <OutputBlock text={jsonText(value)} copyLabel={copyLabel} />;
}

export function Section({ label, children }: { label: string; children: ComponentChildren }) {
	return (
		<div className="tool-section">
			<div className="tool-section-label">{label}</div>
			{children}
		</div>
	);
}
