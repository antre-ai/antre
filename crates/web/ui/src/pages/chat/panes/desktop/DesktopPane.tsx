// ── Desktop pane: windows of the apps in tools.desktop.apps ──

import { useEffect, useState } from "preact/hooks";
import { Notice } from "../../../../components/ui/Notice";
import { SelectField } from "../../../../components/ui/Select";
import { EmptyState, Loading } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { LiveScreen } from "../devices/LiveScreen";
import { type DesktopList, listWindows, streamUrl, windowLabel } from "./api";

type Load = { kind: "loading" } | { kind: "ready"; list: DesktopList } | { kind: "error"; message: string };

const REFRESH_MS = 5_000;

export function DesktopPane({ visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [selected, setSelected] = useState<number | null>(null);

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		const refresh = () =>
			listWindows()
				.then((list) => {
					if (cancelled) return;
					setLoad({ kind: "ready", list });
					setSelected((current) =>
						current !== null && list.windows.some((window) => window.id === current)
							? current
							: (list.windows[0]?.id ?? null),
					);
				})
				.catch((reason: Error) => {
					if (!cancelled) setLoad({ kind: "error", message: reason.message });
				});
		void refresh();
		const timer = window.setInterval(refresh, REFRESH_MS);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [visible]);

	if (load.kind === "loading") return <Loading block />;
	if (load.kind === "error") {
		return (
			<Notice tone="error" compact className="m-3">
				{load.message}
			</Notice>
		);
	}
	const { list } = load;
	if (!list.enabled) {
		return (
			<EmptyState icon="monitor" title={t("desktop.disabled")}>
				{t("desktop.disabledHint")}
			</EmptyState>
		);
	}
	const current = list.windows.find((window) => window.id === selected) ?? null;

	return (
		<div className="side-pane">
			<div className="side-pane__bar">
				<SelectField
					id="desktop-window"
					className="w-full"
					layout="row"
					size="sm"
					label={t("desktop.window")}
					value={current ? String(current.id) : ""}
					onChange={(value) => setSelected(value ? Number(value) : null)}
					placeholder={list.windows.length === 0 ? t("desktop.none") : undefined}
					options={list.windows.map((window) => ({ value: String(window.id), label: windowLabel(window) }))}
				/>
			</div>
			{list.error ? (
				<div className="side-pane__notice">
					<Notice tone="error" compact>
						{list.error}
					</Notice>
				</div>
			) : null}
			{current ? (
				<LiveScreen
					key={current.id}
					url={streamUrl(current.id)}
					label={windowLabel(current)}
					icon="monitor"
					mode="pointer"
					controlDisabledReason={list.input ? undefined : t("desktop.inputOff")}
				/>
			) : (
				<EmptyState icon="monitor" title={t("desktop.emptyHint")}>
					{t("desktop.permissions")}
				</EmptyState>
			)}
		</div>
	);
}
