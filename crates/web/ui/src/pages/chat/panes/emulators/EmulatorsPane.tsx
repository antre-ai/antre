// ── Emulators pane: Android emulators and iOS Simulators ────
//
// Lists what the gateway host runs and streams the picked device. Booting
// and installing are left to the agent's `emulator` tool or the SDK.

import { useEffect, useState } from "preact/hooks";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { LiveScreen, type ScreenInput } from "../devices/LiveScreen";
import { type EmulatorDevice, type EmulatorList, listDevices, streamUrl } from "./api";

type Load = { kind: "loading" } | { kind: "ready"; list: EmulatorList } | { kind: "error"; message: string };

const REFRESH_MS = 5_000;

function deviceLabel(device: EmulatorDevice, t: (key: string) => string): string {
	const state = device.state === "booted" ? "" : ` · ${t(`emulators.state.${device.state}`)}`;
	return `${device.name}${state}`;
}

export function EmulatorsPane({ visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [load, setLoad] = useState<Load>({ kind: "loading" });
	const [selected, setSelected] = useState<string | null>(null);

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		const refresh = () =>
			listDevices()
				.then((list) => {
					if (cancelled) return;
					setLoad({ kind: "ready", list });
					setSelected((current) => {
						const booted = list.devices.filter((device) => device.state === "booted");
						if (current && booted.some((device) => device.id === current)) return current;
						return booted[0]?.id ?? null;
					});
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

	if (load.kind === "loading") {
		return (
			<div className="side-pane">
				<p className="side-pane__notice">{t("loading")}</p>
			</div>
		);
	}
	if (load.kind === "error") {
		return (
			<div className="side-pane">
				<p className="side-pane__notice" role="alert">
					{load.message}
				</p>
			</div>
		);
	}
	const { list } = load;
	if (!list.enabled) {
		return (
			<div className="side-pane">
				<p className="side-pane__notice">{t("emulators.disabled")}</p>
			</div>
		);
	}
	const device = list.devices.find((candidate) => candidate.id === selected) ?? null;
	const booted = list.devices.filter((candidate) => candidate.state === "booted");
	const iosWatchOnly = device?.platform === "ios" && !device.canInput;

	const keys = (send: (input: ScreenInput) => void) => (
		<>
			{device?.platform === "android" ? (
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm"
					onClick={() => send({ type: "key", key: "back" })}
				>
					{t("emulators.back")}
				</button>
			) : null}
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm"
				onClick={() => send({ type: "key", key: "home" })}
			>
				{t("emulators.home")}
			</button>
			{device?.platform === "android" ? (
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm"
					onClick={() => send({ type: "key", key: "app_switch" })}
				>
					{t("emulators.apps")}
				</button>
			) : null}
		</>
	);

	return (
		<div className="side-pane side-pane--emulators">
			<div className="side-pane__bar">
				<label className="side-pane__title" htmlFor="emulator-device">
					{t("emulators.device")}
				</label>
				<select
					id="emulator-device"
					className="side-screen__select"
					value={selected ?? ""}
					onChange={(event) => setSelected((event.target as HTMLSelectElement).value || null)}
				>
					{booted.length === 0 ? <option value="">{t("emulators.none")}</option> : null}
					{list.devices.map((candidate) => (
						<option key={candidate.id} value={candidate.id} disabled={candidate.state !== "booted"}>
							{deviceLabel(candidate, t)}
						</option>
					))}
				</select>
			</div>
			{device ? (
				<LiveScreen
					key={device.id}
					url={streamUrl(device.id)}
					label={device.name}
					mode="touch"
					controls={keys}
					controlDisabledReason={iosWatchOnly ? t("emulators.needIdb") : undefined}
				/>
			) : (
				<p className="side-pane__notice">{t("emulators.bootHint")}</p>
			)}
		</div>
	);
}
