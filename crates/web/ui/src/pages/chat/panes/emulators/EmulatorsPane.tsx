// ── Emulators pane: Android emulators and iOS Simulators ────
//
// Lists what the gateway host runs and streams the picked device. Booting
// and installing are left to the agent's `emulator` tool or the SDK.

import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { Notice } from "../../../../components/ui/Notice";
import { SelectField } from "../../../../components/ui/Select";
import { EmptyState, Loading } from "../../../../components/ui/States";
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
			<EmptyState icon="smartphone" title={t("emulators.disabled")}>
				{t("emulators.disabledHint")}
			</EmptyState>
		);
	}
	const device = list.devices.find((candidate) => candidate.id === selected) ?? null;
	const booted = list.devices.filter((candidate) => candidate.state === "booted");
	const iosWatchOnly = device?.platform === "ios" && !device.canInput;

	const keyButton = (send: (input: ScreenInput) => void, key: string, label: string) => (
		<Button size="sm" variant="ghost" onClick={() => send({ type: "key", key })}>
			{label}
		</Button>
	);
	const keys = (send: (input: ScreenInput) => void) => (
		<>
			{device?.platform === "android" ? keyButton(send, "back", t("emulators.back")) : null}
			{keyButton(send, "home", t("emulators.home"))}
			{device?.platform === "android" ? keyButton(send, "app_switch", t("emulators.apps")) : null}
		</>
	);

	return (
		<div className="side-pane">
			<div className="side-pane__bar">
				<SelectField
					id="emulator-device"
					className="w-full"
					layout="row"
					size="sm"
					label={t("emulators.device")}
					value={selected ?? ""}
					onChange={(value) => setSelected(value || null)}
					placeholder={booted.length === 0 ? t("emulators.none") : undefined}
					options={list.devices.map((candidate) => ({
						value: candidate.id,
						label: deviceLabel(candidate, t),
						disabled: candidate.state !== "booted",
					}))}
				/>
			</div>
			{device ? (
				<LiveScreen
					key={device.id}
					url={streamUrl(device.id)}
					label={device.name}
					icon="smartphone"
					mode="touch"
					controls={keys}
					controlDisabledReason={iosWatchOnly ? t("emulators.needIdb") : undefined}
				/>
			) : (
				<EmptyState icon="smartphone" title={t("emulators.none")}>
					{t("emulators.bootHint")}
				</EmptyState>
			)}
		</div>
	);
}
