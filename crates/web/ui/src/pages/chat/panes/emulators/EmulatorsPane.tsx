// ── Emulators pane: Android emulators and iOS Simulators ────
//
// Lists what the gateway host runs and streams the picked device. Booting
// and installing are left to the agent's `emulator` tool or the SDK.

import { useState } from "preact/hooks";
import { RichText } from "../../../../components/RichText";
import { Button } from "../../../../components/ui/Button";
import { List, ListRow } from "../../../../components/ui/List";
import { Select } from "../../../../components/ui/Select";
import { EmptyState } from "../../../../components/ui/States";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { LiveScreen, type ScreenInput } from "../devices/LiveScreen";
import { useHostList } from "../devices/use-host-list";
import { type EmulatorDevice, listDevices, streamUrl } from "./api";

function deviceLabel(device: EmulatorDevice, t: (key: string) => string): string {
	const state = device.state === "booted" ? "" : ` · ${t(`emulators.state.${device.state}`)}`;
	return `${device.name}${state}`;
}

export function EmulatorsPane({ visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [selected, setSelected] = useState<string | null>(null);
	const [list, placeholder] = useHostList(visible, listDevices, ({ devices }) =>
		setSelected((current) => {
			const booted = devices.filter((device) => device.state === "booted");
			return booted.some((device) => device.id === current) ? current : (booted[0]?.id ?? null);
		}),
	);

	if (!list) return placeholder;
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
