import type { VNode } from "preact";

/** The server writes "2026-12-19 02:35:11", in UTC, which no date parser reads as it is. */
export function UtcTime({ value }: { value: string }): VNode {
	return <time dateTime={value.includes("T") ? value : `${value.replace(" ", "T")}Z`}>{value}</time>;
}
