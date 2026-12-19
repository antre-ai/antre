// ── Sentences about what a mod asks for and what it lost ─────

import { formatBytes } from "../../../format";
import { t } from "../../../i18n";
import type { CapabilityView, ModInfo, SkippedPart } from "../../../mods/types";
import { serverText } from "../../../server-text";

/** The permission each part of a mod needs. */
const PART_PERMISSION: Record<string, string> = {
	tools: "tool",
	panels: "ui:pane",
	statusItems: "ui:status",
	commands: "ui:palette",
	settings: "ui:settings",
	toasts: "ui:notify",
};

/** The sentence for a capability such as `net:api.example.com` or `hook:PreToolUse:observe`. */
export function capabilityText({ capability, description }: CapabilityView): string {
	const [kind, ...rest] = capability.split(":");
	switch (kind) {
		case "storage":
			return serverText("mods:capability.storage", description, { size: formatBytes(Number(rest[0])) });
		case "net":
			return serverText("mods:capability.net", description, { host: rest.join(":") });
		case "hook":
			return serverText(`mods:capability.hook.${rest[1]}`, description, { event: rest[0] });
		case "ui":
			return serverText(`mods:capability.ui.${rest[0]}`, description);
		default:
			return serverText(`mods:capability.${kind}`, description);
	}
}

/** Why the mod is not running, or null. */
export function errorText({ error, stoppedBy }: ModInfo): string | null {
	return stoppedBy ? t(`mods:stoppedBy.${stoppedBy.reason}`, { id: stoppedBy.id }) : error;
}

export function skippedText(skipped: SkippedPart): string {
	if (skipped.part === "hookEvents") return t("mods:skippedParts.hookEvents", { hook: skipped.hook ?? "" });
	return t("mods:skippedParts.refused", {
		part: t(`mods:skippedParts.part.${skipped.part}`),
		permission: PART_PERMISSION[skipped.part] ?? "",
	});
}
