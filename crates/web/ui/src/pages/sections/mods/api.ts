// ── Mods management RPC ──────────────────────────────────────

import { sendRpc } from "../../../helpers";
import type { ModInfo, SettingsView } from "../../../mods/types";
import { reasonOf } from "../../../refusal";

export interface Outcome<T> {
	value?: T;
	error?: string;
}

async function call<T>(method: string, params: unknown, timeoutMs = 30_000): Promise<Outcome<T>> {
	const res = await sendRpc<T>(method, params, timeoutMs);
	if (res.ok) return { value: res.payload as T };
	return { error: reasonOf(res.error) };
}

export function listMods(): Promise<Outcome<{ mods: ModInfo[] }>> {
	return call("mods.list", {});
}

export interface InstallOutcome {
	status: "installed" | "unchanged" | "updated" | "update_pending";
	id: string;
}

export function installMod(path: string): Promise<Outcome<InstallOutcome>> {
	return call("mods.install", { path }, 60_000);
}

/** Approve the capability set `consentHash` names, refusing `deny`. The
 * gateway only accepts this from an interactive session. */
export function grantMod(id: string, consentHash: string, deny: string[]): Promise<Outcome<ModInfo>> {
	return call("mods.grant", { id, consentHash, deny, enable: true });
}

export function setEnabled(id: string, enabled: boolean): Promise<Outcome<ModInfo>> {
	return call(enabled ? "mods.enable" : "mods.disable", { id });
}

export function revokeMod(id: string): Promise<Outcome<ModInfo>> {
	return call("mods.revoke", { id });
}

export function uninstallMod(id: string): Promise<Outcome<unknown>> {
	return call("mods.uninstall", { id });
}

export function getSettings(id: string): Promise<Outcome<SettingsView>> {
	return call("mods.settings.get", { id });
}

export function saveSettings(id: string, values: Record<string, unknown>): Promise<Outcome<SettingsView>> {
	return call("mods.settings.set", { id, values });
}
