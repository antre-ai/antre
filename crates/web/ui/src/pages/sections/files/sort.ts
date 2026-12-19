import type { Sort } from "../../../components/ui/Table";
import type { FileEntry } from "./api";

type SortDirection = Sort["direction"];

export interface FileSort extends Sort {
	column: "name" | "modifiedAt" | "sizeBytes";
}

function compareNullableNumbers(left: number | null, right: number | null, direction: SortDirection): number {
	if (left === null && right === null) return 0;
	if (left === null) return 1;
	if (right === null) return -1;
	return direction === "ascending" ? left - right : right - left;
}

/** Folders first, then what has no date or size last, whatever the direction. */
export function sortedEntries(entries: FileEntry[], sort: FileSort): FileEntry[] {
	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Each sort key has distinct null and direction semantics.
	return entries.slice().sort((left, right) => {
		const leftFolder = left.kind === "directory";
		const rightFolder = right.kind === "directory";
		if (leftFolder !== rightFolder) return leftFolder ? -1 : 1;

		let comparison = 0;
		if (sort.column === "name") {
			comparison = left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
			if (sort.direction === "descending") comparison *= -1;
		} else if (sort.column === "modifiedAt") {
			const leftTime = left.modifiedAt ? Date.parse(left.modifiedAt) : null;
			const rightTime = right.modifiedAt ? Date.parse(right.modifiedAt) : null;
			comparison = compareNullableNumbers(
				leftTime !== null && Number.isNaN(leftTime) ? null : leftTime,
				rightTime !== null && Number.isNaN(rightTime) ? null : rightTime,
				sort.direction,
			);
		} else {
			comparison = compareNullableNumbers(left.sizeBytes, right.sizeBytes, sort.direction);
		}

		return comparison || left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
	});
}
