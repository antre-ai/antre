import { exportUrl } from "./api";
import type { ExportFormat } from "./types";

/** With `download`, an export that fails does not take the place of the app. */
export function downloadExport(designId: string, format: ExportFormat, version: number | null): void {
	const link = document.createElement("a");
	link.href = exportUrl(designId, format, version);
	link.download = "";
	link.rel = "noopener";
	document.body.appendChild(link);
	link.click();
	link.remove();
}
