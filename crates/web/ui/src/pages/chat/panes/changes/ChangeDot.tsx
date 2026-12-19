import type { VNode } from "preact";
import { StatusDot, type Tone } from "../../../../components/ui/Badge";
import { useTranslation } from "../../../../i18n";
import type { ChangeStatus } from "./api";

const TONES: Record<ChangeStatus, Tone> = { added: "ok", modified: "accent", deleted: "error" };

/** What the agent did to a file, beside its name in a list. */
export function ChangeDot({ status }: { status: ChangeStatus }): VNode {
	const { t } = useTranslation("panes");
	return <StatusDot tone={TONES[status]} label={t(`status_${status}`)} />;
}
