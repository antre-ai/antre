// ── Skill source constants ───────────────────────────────────
// Mirrors antre_skills::types::SkillSource on the Rust side.
// Uses a const object instead of an enum to produce cleaner JS output.

import { hasTranslation, t } from "../i18n";

export const SkillSource = {
	Project: "project",
	Personal: "personal",
	Plugin: "plugin",
	Registry: "registry",
	Bundled: "bundled",
} as const;

/** Sources that are stored as local files (can be deleted, not just disabled). */
export function isDiscoveredSource(source: string | undefined): boolean {
	return source === SkillSource.Personal || source === SkillSource.Project;
}

/** Where a skill comes from, in words; a skill of a repository gives the address of the repository. */
export function skillSourceLabel(source: string): string {
	if (source.startsWith("clawhub:")) return `ClawHub ${source.slice("clawhub:".length)}`;
	const key = `skills:source.${source}`;
	return hasTranslation(key) ? t(key) : source;
}

// ── Bundled category display metadata ────────────────────────

export interface BundledCategory {
	name: string;
	count: number;
	enabled: boolean;
}

function categoryKey(name: string): string {
	return name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

export function categoryLabel(name: string): string {
	const key = `skills:categories.${categoryKey(name)}.label`;
	if (hasTranslation(key)) return t(key);
	return name
		.split("-")
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(" ");
}

export function categoryDescription(name: string): string {
	const key = `skills:categories.${categoryKey(name)}.description`;
	return hasTranslation(key) ? t(key) : "";
}
