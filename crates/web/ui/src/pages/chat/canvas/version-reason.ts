// ── Why a version of a design exists ─────────────────────────

import { serverText } from "../../../server-text";
import type { DesignVersion } from "./types";

export function versionReason({ reason, reasonCode, reasonVersion }: DesignVersion): string {
	if (!reasonCode) return reason;
	return serverText(`canvas:reason.${reasonCode}`, reason, { version: reasonVersion });
}
