import type { VNode } from "preact";
import { StatusDot } from "../components/ui/Badge";
import { useTranslation } from "../i18n";

/** Beside the name of the app. Without a connection, the words stand next to it. */
export function ConnectionDot({ live }: { live: boolean }): VNode {
	const { t } = useTranslation("common");
	return <StatusDot tone={live ? "ok" : "warn"} label={live ? t("status.connected") : undefined} />;
}
