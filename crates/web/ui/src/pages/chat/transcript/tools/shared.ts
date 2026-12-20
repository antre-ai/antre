// ── Reading the arguments and the result of a tool call ─────

import { t } from "../../../../i18n";
import { isRecord } from "../../../../is-record";
import type { ToolItem } from "../model";

export type JsonRecord = Record<string, unknown>;

export function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** What was asked of a tool: a call of the transcript, or the one that runs in a row of the session list. */
export type ToolCall = Pick<ToolItem, "name" | "args">;

export function arg(item: Pick<ToolItem, "args">, ...keys: string[]): string {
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

/** The code of a command that ended badly although the call itself went well. */
export function failedExit(item: ToolItem): number | null {
	if (item.status !== "ok" || !isRecord(item.result)) return null;
	return num(item.result.exit_code) || null;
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

/** A row of a command or a message, which may be long, named by its start. */
export function rowName(text: string): string {
	return truncateText(text, 80).text;
}

export type CountUnit = "line" | "file" | "match" | "result" | "source" | "task";

/** "3 files", localized with plural forms. */
export function countLabel(count: number, unit: CountUnit): string {
	return t(`chat:tools.count_${unit}`, { count });
}
