// ── Desktop pane API (`/api/desktop/*`) ─────────────────────

import { wsUrl } from "../composer";

export interface DesktopWindow {
	id: number;
	app: string;
	title: string;
	width: number;
	height: number;
	focused: boolean;
}

export interface DesktopList {
	enabled: boolean;
	input?: boolean;
	windows: DesktopWindow[];
	error?: string;
}

export async function listWindows(): Promise<DesktopList> {
	const response = await fetch("/api/desktop/windows", { credentials: "same-origin" });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as DesktopList;
}

export function streamUrl(windowId: number): string {
	return wsUrl("/api/desktop/ws", { window: windowId });
}

export function windowLabel(window: DesktopWindow): string {
	return window.title ? `${window.app} — ${window.title}` : window.app;
}
