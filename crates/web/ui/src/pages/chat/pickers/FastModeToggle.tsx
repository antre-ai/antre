// ── Fast mode of the session, for models with a faster tier ──

import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { ChipButton } from "../../../components/ui/Chip";
import { fastModeEnabled, toggleFastMode, trackFastMode } from "../../../fast-mode-toggle";
import { useTranslation } from "../../../i18n";
import { modelStore } from "../../../stores/model-store";

export function FastModeToggle(): VNode | null {
	const { t } = useTranslation("chat");
	useEffect(trackFastMode, []);
	if (!modelStore.selectedModel.value?.supportsFastMode) return null;
	const enabled = fastModeEnabled.value;
	return (
		<ChipButton
			id="fastModeBtn"
			icon="bolt"
			pressed={enabled}
			label={t("fastMode.label")}
			title={enabled ? t("fastMode.on") : t("fastMode.off")}
			onClick={() => void toggleFastMode()}
		>
			{t("fastShort")}
		</ChipButton>
	);
}
