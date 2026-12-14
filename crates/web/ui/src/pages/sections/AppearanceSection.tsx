// ── Appearance section ───────────────────────────────────────
//
// Light, dark and system themes; the account menu offers the same choice.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { SectionHeading, SubHeading } from "../../components/forms";
import { useTranslation } from "../../i18n";
import { setThemeMode, type ThemeMode, themeMode } from "../../theme";

const MODES: Array<{ mode: ThemeMode; icon: string }> = [
	{ mode: "light", icon: "icon-sun" },
	{ mode: "dark", icon: "icon-moon" },
	{ mode: "system", icon: "icon-monitor" },
];

export function AppearanceSection(): VNode {
	const { t } = useTranslation("settings");
	const [current, setCurrent] = useState<ThemeMode>(themeMode());
	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("appearance.title")} />
			<div className="max-w-form flex flex-col gap-2">
				<SubHeading title={t("appearance.theme")} />
				<p className="text-xs text-[var(--muted)] m-0">{t("appearance.themeHint")}</p>
				<fieldset className="grid grid-cols-3 gap-2 border-0 p-0 m-0">
					<legend className="sr-only">{t("appearance.theme")}</legend>
					{MODES.map(({ mode, icon }) => (
						<label
							key={mode}
							className={`backend-card items-center gap-1.5 text-[var(--text)]${current === mode ? " selected" : ""}`}
						>
							<input
								type="radio"
								name="theme-mode"
								className="sr-only"
								checked={current === mode}
								onChange={() => {
									setThemeMode(mode);
									setCurrent(mode);
								}}
							/>
							<span className={`icon icon-md ${icon}`} aria-hidden="true" />
							<span className="text-sm">{t(`appearance.${mode}`)}</span>
						</label>
					))}
				</fieldset>
			</div>
		</div>
	);
}
