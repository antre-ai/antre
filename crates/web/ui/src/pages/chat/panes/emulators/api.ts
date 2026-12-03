// ── Emulators pane API (`/api/emulators/*`) ─────────────────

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
	const response = await fetch("/api/emulators/devices", { credentials: "same-origin" });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as EmulatorList;
}

export function streamUrl(deviceId: string): string {
	return wsUrl("/api/emulators/ws", { device: deviceId });
}
