// ── A skill of a repository, in place of the list that opened it ──

import { useSignal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { Notice } from "../../components/ui/Notice";
import { t } from "../../i18n";
import { useFailure } from "../../outcomes";
import { reasonOf } from "../../refusal";
import { SkillFacts } from "./SkillFacts";
import { changeSkill, fetchAll, type SkillDetail } from "./store";

interface SkillDetailPanelProps {
	detail: SkillDetail;
	source: string;
	/** Why no skill of the repository can be turned on now. */
	blocked?: string;
	onClose: () => void;
	onEnabled: (enabled: boolean) => void;
	/** Gets the focus when the panel opens. */
	panelRef: RefObject<HTMLDivElement | null>;
}

export function SkillDetailPanel({
	detail,
	source,
	blocked,
	onClose,
	onEnabled,
	panelRef,
}: SkillDetailPanelProps): VNode {
	const busy = useSignal(false);
	const [failure, setFailure] = useFailure();
	const { name, enabled } = detail;

	async function toggle(): Promise<void> {
		busy.value = true;
		setFailure(null);
		const res = await changeSkill(enabled ? "disable" : "enable", name, source);
		busy.value = false;
		if (!res?.ok) {
			const failed = enabled ? "skills:disableSkillFailed" : "skills:enableSkillFailed";
			setFailure(t(failed, { name, error: reasonOf(res?.error) }));
			return;
		}
		onEnabled(!enabled);
		fetchAll();
	}

	return (
		<section
			ref={panelRef}
			tabIndex={-1}
			data-opened
			aria-label={detail.display_name || name}
			className="flex flex-col gap-3 pt-2 outline-none"
		>
			<div className="flex flex-wrap items-center gap-2">
				<h4 className="min-w-0 flex-1 break-words font-code text-label text-ink-strong">
					{detail.display_name || name}
				</h4>
				<Button
					size="sm"
					variant={enabled ? "neutral" : "primary"}
					busy={busy.value}
					disabledReason={enabled ? undefined : blocked}
					onClick={() => void toggle()}
				>
					{enabled ? t("common:actions.disable") : t("common:actions.enable")}
				</Button>
				<IconButton icon="x" label={t("common:actions.close")} onClick={onClose} />
			</div>
			{failure ? <Notice tone="error">{failure}</Notice> : null}
			<SkillFacts detail={detail} />
		</section>
	);
}
