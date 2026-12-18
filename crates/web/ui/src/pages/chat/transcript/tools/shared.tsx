// ── Building blocks shared by tool renderers ────────────────

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { IconButton } from "../../../../components/ui/IconButton";
import { t } from "../../../../i18n";
import { copyToClipboard } from "../../../../ui";
import type { ToolItem } from "../model";

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function arg(item: ToolItem, ...keys: string[]): string {
	for (const key of keys) {
		const value = str(item.args[key]).trim();
		if (value) return value;
	}
	return "";
}

/** The tool result as an object; string results are wrapped as `{ text }`. */
export function resultRecord(item: ToolItem): JsonRecord | null {
	if (isRecord(item.result)) return item.result;
	if (typeof item.result === "string" && item.result) {
		try {
			const parsed: unknown = JSON.parse(item.result);
			if (isRecord(parsed)) return parsed;
		} catch {
			// Plain text result.
		}
		return { text: item.result };
	}
	return null;
}

/** Last path segments, so long absolute paths stay readable in a header. */
export function shortPath(path: string, segments = 3): string {
	const parts = path.split("/").filter(Boolean);
	if (parts.length <= segments) return path;
	return `…/${parts.slice(-segments).join("/")}`;
}

export function truncateText(text: string, max: number): { text: string; truncated: boolean } {
	if (text.length <= max) return { text, truncated: false };
	return { text: `${text.slice(0, max)}…`, truncated: true };
}

export type CountUnit = "line" | "file" | "match" | "result" | "source" | "task";

/** "3 files", localized with plural forms. */
export function countLabel(count: number, unit: CountUnit): string {
	return t(`chat:tools.count_${unit}`, { count });
}

const COPIED_RESET_MS = 1500;

interface CopyButtonProps {
	text: string;
	label: string;
	className?: string;
}

/** Small copy icon that turns into a check for a moment once the text is copied. */
export function CopyButton({ text, label, className = "" }: CopyButtonProps) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<IconButton
			icon={copied ? "check" : "copy"}
			label={copied ? t("chat:tools.copied") : label}
			className={`tool-copy-btn${copied ? " copied" : ""} ${className}`.trim()}
			onClick={(event) => {
				event.stopPropagation();
				void copyToClipboard(text, "", t("chat:menu.copyFailed")).then((ok) => setCopied(ok));
			}}
		/>
	);
}

interface InputBoxProps {
	text: string;
	copyLabel: string;
	/** Shell prompt shown before the text, never copied. */
	prompt?: string;
	title?: string;
}

/** What the call was given (a command, a path), in a rounded box with its own copy button. */
export function InputBox({ text, copyLabel, prompt, title }: InputBoxProps) {
	if (!text) return null;
	return (
		<div className="tool-input">
			<code className="tool-input-text" title={title}>
				{prompt ? <span className="exec-prompt-char">{`${prompt} `}</span> : null}
				<span data-cmd>{text}</span>
			</code>
			<CopyButton text={text} label={copyLabel} />
		</div>
	);
}

interface OutputProps {
	text: string;
	className?: string;
	maxChars?: number;
	/** Tooltip of the copy button; it copies the whole text, even when the view is truncated. */
	copyLabel?: string;
}

export function OutputBlock({ text, className = "", maxChars = 20_000, copyLabel }: OutputProps) {
	if (!text) return null;
	const shown = truncateText(text, maxChars);
	return (
		<div className="tool-output">
			<pre className={`exec-output ${className}`.trim()}>
				{shown.text}
				{shown.truncated ? (
					<span className="text-ink-muted">{`\n${t("chat:tools.moreChars", { count: text.length - maxChars })}`}</span>
				) : null}
			</pre>
			<CopyButton text={text} label={copyLabel ?? t("chat:menu.copyOutput")} className="tool-output-copy" />
		</div>
	);
}

export function JsonBlock({ value, copyLabel }: { value: unknown; copyLabel?: string }) {
	if (value === undefined || value === null) return null;
	let text: string;
	try {
		text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
	} catch {
		text = String(value);
	}
	return <OutputBlock text={text} className="tool-json" copyLabel={copyLabel} />;
}

export function Section({ label, children }: { label: string; children: ComponentChildren }) {
	return (
		<div className="tool-section">
			<div className="tool-section-label">{label}</div>
			{children}
		</div>
	);
}
