// ── Appearance section ───────────────────────────────────────
//
// Light, dark and system themes; the account menu offers the same choice.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import type { IconName } from "../../components/ui/Icon";
import { Section } from "../../components/ui/Page";
import { useTranslation } from "../../i18n";
import { setThemeMode, type ThemeMode, themeMode } from "../../theme";
import { SettingsSectionPage } from "./SettingsSectionPage";

const MODES: Array<{ mode: ThemeMode; icon: IconName }> = [
	{ mode: "light", icon: "sun" },
	{ mode: "dark", icon: "moon" },
	{ mode: "system", icon: "monitor" },
];

export function AppearanceSection(): VNode {
	const { t } = useTranslation("settings");
	const [current, setCurrent] = useState<ThemeMode>(themeMode());
	return (
		<SettingsSectionPage width="normal" title={t("appearance.title")}>
			<Section title={t("appearance.theme")} hint={t("appearance.themeHint")}>
				<ChoiceCards
					label={t("appearance.theme")}
					options={MODES.map(({ mode, icon }) => ({ value: mode, title: t(`appearance.${mode}`), icon }))}
					value={current}
					onChange={(mode) => {
						setThemeMode(mode);
						setCurrent(mode);
					}}
				/>
			</Section>
		</SettingsSectionPage>
	);
}
