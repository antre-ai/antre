// ── Emulators pane API (`/api/emulators/*`) ─────────────────

import { fetchOrThrow } from "../../../../refusal";
import { wsUrl } from "../composer";

export type DevicePlatform = "android" | "ios";
export type DeviceState = "booted" | "booting" | "shutdown" | "offline" | "unauthorized";

export interface EmulatorDevice {
	id: string;
	platform: DevicePlatform;
	name: string;
	state: DeviceState;
	virtualDevice: boolean;
	canInput: boolean;
}

export interface EmulatorList {
	enabled: boolean;
	available?: { android: boolean; ios: boolean; iosInput: boolean };
	devices: EmulatorDevice[];
}

export async function listDevices(): Promise<EmulatorList> {
	const response = await fetchOrThrow("/api/emulators/devices", { credentials: "same-origin" });
	return (await response.json()) as EmulatorList;
}

export function streamUrl(deviceId: string): string {
	return wsUrl("/api/emulators/ws", { device: deviceId });
}
