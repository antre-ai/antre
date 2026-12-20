// ── Sections of the settings ────────────────────────────────
//
// The menu lists categories, named after what one comes to change. A category
// with several sections shows them as tabs, or as a second list on a phone.

import type { IconName } from "../components/ui/Icon";
import { formatList } from "../format";
import * as gon from "../gon";
import { t } from "../i18n";
import { nativeApp } from "../native-app";
import { textsMatch } from "../text-search";

export interface SectionEntry {
	/** Its address, after `/settings/`. */
	id: string;
	/** English name, also found by the search in every language. */
	label: string;
	icon: IconName;
}

export interface SectionCategory {
	/** An address too, unless it has a single section. Never the id of a section. */
	id: string;
	icon: IconName;
	sections: SectionEntry[];
}

export interface SectionGroup {
	id: "you" | "agent" | "connections" | "installation";
	categories: SectionCategory[];
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** A category that is only one section has its name and its address. */
function single(section: SectionEntry): SectionCategory {
	return { id: section.id, icon: section.icon, sections: [section] };
}

const GROUPS: SectionGroup[] = [
	{
		id: "you",
		categories: [
			single({ id: "profile", label: "User profile", icon: "user" }),
			single({ id: "appearance", label: "Appearance", icon: "palette" }),
			single({ id: "notifications", label: "Notifications", icon: "bell" }),
			single({ id: "app", label: "This app", icon: "smartphone" }),
		],
	},
	{
		id: "agent",
		categories: [
			single({ id: "providers", label: "Models and providers", icon: "cpu" }),
			single({ id: "agents", label: "Agents", icon: "agent" }),
			{
				id: "knowledge",
				icon: "brain",
				sections: [
					{ id: "memory", label: "Memory", icon: "brain" },
					{ id: "learning", label: "Learning", icon: "layers" },
				],
			},
			{
				id: "abilities",
				icon: "wrench",
				sections: [
					{ id: "skills", label: "Skills", icon: "book" },
					{ id: "tools", label: "Tools", icon: "wrench" },
					{ id: "mods", label: "Mods", icon: "puzzle" },
				],
			},
			{
				id: "speech",
				icon: "mic",
				sections: [
					{ id: "voice", label: "Voice", icon: "mic" },
					{ id: "phone", label: "Phone", icon: "phone" },
				],
			},
		],
	},
	{
		id: "connections",
		categories: [
			single({ id: "channels", label: "Channels", icon: "chat" }),
			{
				id: "apps",
				icon: "plug",
				sections: [
					{ id: "connectors", label: "Connectors", icon: "link" },
					{ id: "mcp", label: "MCP", icon: "plug" },
				],
			},
			{
				id: "automation",
				icon: "clock",
				sections: [
					{ id: "crons", label: "Cron jobs", icon: "clock" },
					{ id: "webhooks", label: "Webhooks", icon: "webhook" },
					{ id: "hooks", label: "Hooks", icon: "hook" },
					{ id: "heartbeat", label: "Heartbeat", icon: "pulse" },
				],
			},
		],
	},
	{
		id: "installation",
		categories: [
			{
				id: "workspace",
				icon: "folder",
				sections: [
					{ id: "projects", label: "Projects", icon: "folder" },
					{ id: "files", label: "Files", icon: "file" },
					{ id: "environment", label: "Environment variables", icon: "sliders" },
				],
			},
			{
				id: "machines",
				icon: "server",
				sections: [
					{ id: "nodes", label: "Nodes", icon: "cpu" },
					{ id: "ssh", label: "SSH", icon: "server" },
					{ id: "sandboxes", label: "Sandboxes", icon: "box" },
				],
			},
			{
				id: "access",
				icon: "shield",
				sections: [
					{ id: "security", label: "Authentication", icon: "key" },
					{ id: "devices", label: "Devices", icon: "smartphone" },
					{ id: "remote-access", label: "Remote access", icon: "globe" },
					{ id: "vault", label: "Encryption", icon: "lock" },
					{ id: "network-audit", label: "Network audit", icon: "radar" },
				],
			},
			{
				id: "system",
				icon: "activity",
				sections: [
					{ id: "monitoring", label: "Monitoring", icon: "activity" },
					{ id: "logs", label: "Logs", icon: "scroll" },
					{ id: "terminal", label: "Terminal", icon: "terminal" },
					{ id: "import", label: "Import and export", icon: "import" },
					{ id: "config", label: "Configuration", icon: "sliders" },
				],
			},
			{
				id: "developers",
				icon: "code",
				sections: [
					{ id: "openai-api", label: "OpenAI-compatible API", icon: "code" },
					{ id: "graphql", label: "GraphQL", icon: "graph" },
					{ id: "instrumentation", label: "Instrumentation", icon: "eye" },
				],
			},
			single({ id: "about", label: "About", icon: "info" }),
		],
	},
];

function isOffered({ id }: SectionEntry): boolean {
	if (id === "app") return !!nativeApp()?.serversUrl;
	if (id === "graphql") return !!gon.get("graphql_enabled");
	if (id === "connectors") return !!gon.get("connectors_enabled");
	if (id === "vault") {
		const status = gon.get("vault_status");
		return !!status && status !== "disabled";
	}
	return true;
}

/** Those of this server and of this device. */
export function visibleGroups(): SectionGroup[] {
	return GROUPS.map((group) => ({
		...group,
		categories: group.categories
			.map((category) => ({ ...category, sections: category.sections.filter(isOffered) }))
			.filter((category) => category.sections.length > 0),
	}));
}

export function visibleCategories(): SectionCategory[] {
	return visibleGroups().flatMap((group) => group.categories);
}

export function visibleSections(): SectionEntry[] {
	return visibleCategories().flatMap((category) => category.sections);
}

export function hasSection(id: string): boolean {
	return visibleSections().some((section) => section.id === id);
}

export function categoryOf(sectionId: string): SectionCategory | undefined {
	return visibleCategories().find((category) => category.sections.some((section) => section.id === sectionId));
}

/** The category of this address. One with a single section has the address of that section. */
export function categoryAt(id: string): SectionCategory | undefined {
	return visibleCategories().find((category) => category.id === id && !hasSection(id));
}

export function sectionLabel(section: SectionEntry, translate: Translate = t): string {
	return translate(`settings:nav.items.${section.id}`, { defaultValue: section.label });
}

export function categoryLabel({ id, sections }: SectionCategory, translate: Translate = t): string {
	const [first] = sections;
	return first.id === id ? sectionLabel(first, translate) : translate(`settings:nav.categories.${id}`);
}

/** What is in it: under its name where there is room for a second line. */
export function categoryHint({ id, sections }: SectionCategory, translate: Translate = t): string {
	if (sections[0].id === id) return translate(`settings:nav.hints.${id}`);
	return formatList(sections.map((section) => sectionLabel(section, translate)));
}

/** What a section is found by: its address, then its name and keywords in the language of the app and in English. */
export function sectionTexts(section: SectionEntry): string[] {
	const keywords = `settings:nav.keywords.${section.id}`;
	return [section.id, section.label, sectionLabel(section), t(keywords), t(keywords, { lng: "en" })];
}

/** Visible sections that `query` finds, the ones with the words in their name first. */
export function findSections(query: string): SectionEntry[] {
	const found = visibleSections().filter((section) => {
		const category = categoryOf(section.id);
		return textsMatch(query, [...sectionTexts(section), ...(category ? [categoryLabel(category)] : [])]);
	});
	const isNamed = (section: SectionEntry): boolean => textsMatch(query, [sectionLabel(section), section.label]);
	return [...found.filter(isNamed), ...found.filter((section) => !isNamed(section))];
}
