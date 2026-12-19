// ── Emulators pane: Android emulators and iOS Simulators ────
//
// Lists what the gateway host runs and streams the picked device. Booting
// and installing are left to the agent's `emulator` tool or the SDK.

import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../../../components/RichText";
import { Button } from "../../../../components/ui/Button";
import { RetryNotice } from "../../../../components/ui/Failures";
import { List, ListRow } from "../../../../components/ui/List";
import { Select } from "../../../../components/ui/Select";
import { EmptyState, Loading } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { reasonOf } from "../../../../refusal";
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
	const [attempt, setAttempt] = useState(0);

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
			<EmptyState icon="smartphone" title={t("emulators.disabled")}>
				<RichText text={t("emulators.disabledHint")} />
			</EmptyState>
		);
	}
	const device = list.devices.find((candidate) => candidate.id === selected) ?? null;
	if (!device) {
		const devices =
			list.devices.length > 0 ? (
				<div className="mt-2 w-full text-left">
					<List label={t("emulators.devices")}>
						{list.devices.map((candidate) => (
							<ListRow
								key={candidate.id}
								title={candidate.name}
								meta={candidate.state === "unauthorized" ? t("emulators.authorizeHint") : undefined}
								trailing={t(`emulators.state.${candidate.state}`)}
							/>
						))}
					</List>
				</div>
			) : undefined;
		return (
			<EmptyState icon="smartphone" title={t("emulators.none")} action={devices}>
				{t("emulators.bootHint")}
			</EmptyState>
		);
	}
	const iosWatchOnly = device.platform === "ios" && !device.canInput;

	const keyButton = (send: (input: ScreenInput) => void, key: string, label: string) => (
		<Button size="sm" onClick={() => send({ type: "key", key })}>
			{label}
		</Button>
	);
	const keys = (send: (input: ScreenInput) => void) => (
		<>
			{device.platform === "android" ? keyButton(send, "back", t("emulators.back")) : null}
			{keyButton(send, "home", t("emulators.home"))}
			{device.platform === "android" ? keyButton(send, "app_switch", t("emulators.apps")) : null}
		</>
	);

	return (
		<div className="side-pane">
			<LiveScreen
				url={streamUrl(device.id)}
				label={device.name}
				icon="smartphone"
				mode="touch"
				picker={
					<Select
						size="sm"
						className="side-screen__picker"
						aria-label={t("emulators.device")}
						value={device.id}
						onChange={setSelected}
						options={list.devices.map((candidate) => ({
							value: candidate.id,
							label: deviceLabel(candidate, t),
							disabled: candidate.state !== "booted",
						}))}
					/>
				}
				controls={keys}
				controlDisabledReason={iosWatchOnly ? t("emulators.needIdb") : undefined}
			/>
		</div>
	);
}
