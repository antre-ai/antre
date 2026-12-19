// ── Desktop pane: windows of the apps in tools.desktop.apps ──

import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../../../components/RichText";
import { Disclosure } from "../../../../components/ui/Disclosure";
import { RetryNotice } from "../../../../components/ui/Failures";
import { Notice } from "../../../../components/ui/Notice";
import { Select } from "../../../../components/ui/Select";
import { EmptyState, Loading } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { reasonOf } from "../../../../refusal";
import { LiveScreen } from "../devices/LiveScreen";
import { type DesktopList, listWindows, streamUrl, windowLabel } from "./api";

type Load = { kind: "loading" } | { kind: "ready"; list: DesktopList } | { kind: "error"; message: string };

const REFRESH_MS = 5_000;

export function DesktopPane({ visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [selected, setSelected] = useState<number | null>(null);
	const [attempt, setAttempt] = useState(0);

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
					if (!cancelled) setLoad({ kind: "error", message: reasonOf(reason) });
				});
		void refresh();
		const timer = window.setInterval(refresh, REFRESH_MS);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [visible, attempt]);

	if (load.kind === "loading") return <Loading block />;
	if (load.kind === "error")
		return (
			<RetryNotice compact className="side-pane__notice" onRetry={() => setAttempt(attempt + 1)}>
				{load.message}
			</RetryNotice>
		);
	const { list } = load;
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
