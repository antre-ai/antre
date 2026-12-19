// ── Names of the sub-agents and modes Antre ships ────────────
// An entry the user wrote or changed keeps its own words.

import { idKey, serverText } from "../../server-text";

interface PresetText {
	id: string;
	name: string;
	theme?: string;
	provenance?: string;
}

interface ModeText {
	id: string;
	name: string;
	description: string;
	builtIn?: boolean;
}

export function presetText(preset: PresetText): { name: string; theme: string } {
	const theme = preset.theme ?? "";
	if (preset.provenance !== "built_in") return { name: preset.name, theme };
	const key = `agents:presets.${idKey(preset.id)}`;
	return { name: serverText(`${key}.name`, preset.name), theme: serverText(`${key}.theme`, theme) };
}

export function modeText(mode: ModeText): { name: string; description: string } {
	if (!mode.builtIn) return { name: mode.name, description: mode.description };
	const key = `agents:modes.${idKey(mode.id)}`;
	return {
		name: serverText(`${key}.name`, mode.name),
		description: serverText(`${key}.description`, mode.description),
	};
}
