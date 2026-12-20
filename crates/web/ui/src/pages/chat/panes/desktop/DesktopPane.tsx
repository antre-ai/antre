// ── Desktop pane: windows of the apps in tools.desktop.apps ──

import { useState } from "preact/hooks";
import { RichText } from "../../../../components/RichText";
import { Disclosure } from "../../../../components/ui/Disclosure";
import { Notice } from "../../../../components/ui/Notice";
import { Select } from "../../../../components/ui/Select";
import { EmptyState } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { LiveScreen } from "../devices/LiveScreen";
import { useHostList } from "../devices/use-host-list";
import { listWindows, streamUrl, windowLabel } from "./api";

export function DesktopPane({ visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [selected, setSelected] = useState<number | null>(null);
	const [list, placeholder] = useHostList(visible, listWindows, ({ windows }) =>
		setSelected((current) =>
			current !== null && windows.some((window) => window.id === current) ? current : (windows[0]?.id ?? null),
		),
	);

	if (!list) return placeholder;
	if (!list.enabled) {
		return (
			<EmptyState icon="monitor" title={t("desktop.disabled")}>
				<RichText text={t("desktop.disabledHint")} />
			</EmptyState>
		);
	}
	const current = list.windows.find((window) => window.id === selected) ?? null;

	return (
		<div className="side-pane">
			{list.error ? (
				<Notice className="side-pane__notice" tone="error" compact>
					{list.error}
				</Notice>
			) : null}
			{current ? (
				<LiveScreen
					url={streamUrl(current.id)}
					label={windowLabel(current)}
					icon="monitor"
					mode="pointer"
					picker={
						<Select
							size="sm"
							className="side-screen__picker"
							aria-label={t("desktop.window")}
							value={String(current.id)}
							onChange={(value) => setSelected(Number(value))}
							options={list.windows.map((window) => ({ value: String(window.id), label: windowLabel(window) }))}
						/>
					}
					controlDisabledReason={list.input ? undefined : t("desktop.inputOff")}
				/>
			) : (
				<EmptyState icon="monitor" title={t("desktop.none")}>
					<Disclosure label={t("desktop.setup")} className="text-left">
						<p>
							<RichText text={t("desktop.appsHint")} />
						</p>
						<p>{t("desktop.permissions")}</p>
					</Disclosure>
				</EmptyState>
			)}
		</div>
	);
}
