// ── Desktop pane: windows of the apps in tools.desktop.apps ──

import { useEffect, useState } from "preact/hooks";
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

	if (load.kind !== "ready") {
		return (
			<div className="side-pane">
				<p className="side-pane__notice" role={load.kind === "error" ? "alert" : undefined}>
					{load.kind === "error" ? load.message : t("loading")}
				</p>
			</div>
		);
	}
	const { list } = load;
	if (!list.enabled) {
		return (
			<div className="side-pane">
				<p className="side-pane__notice">{t("desktop.disabled")}</p>
			</div>
		);
	}
	const current = list.windows.find((window) => window.id === selected) ?? null;

	return (
		<div className="side-pane side-pane--desktop">
			<div className="side-pane__bar">
				<label className="side-pane__title" htmlFor="desktop-window">
					{t("desktop.window")}
				</label>
				<select
					id="desktop-window"
					className="side-screen__select"
					value={selected ?? ""}
					onChange={(event) => {
						const value = (event.target as HTMLSelectElement).value;
						setSelected(value ? Number(value) : null);
					}}
				>
					{list.windows.length === 0 ? <option value="">{t("desktop.none")}</option> : null}
					{list.windows.map((window) => (
						<option key={window.id} value={window.id}>
							{windowLabel(window)}
						</option>
					))}
				</select>
			</div>
			{list.error ? (
				<p className="side-pane__notice" role="alert">
					{list.error}
				</p>
			) : null}
			{current ? (
				<LiveScreen
					key={current.id}
					url={streamUrl(current.id)}
					label={windowLabel(current)}
					mode="pointer"
					controlDisabledReason={list.input ? undefined : t("desktop.inputOff")}
				/>
			) : (
				<>
					<p className="side-pane__notice">{t("desktop.emptyHint")}</p>
					<p className="side-pane__notice">{t("desktop.permissions")}</p>
				</>
			)}
		</div>
	);
}
