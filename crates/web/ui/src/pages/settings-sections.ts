// ── Sections of the settings ────────────────────────────────

import type { IconName } from "../components/ui/Icon";
import * as gon from "../gon";
import { t } from "../i18n";
import { textsMatch } from "../text-search";

export interface SectionEntry {
	id: string;
	/** English name, also found by the search in every language. */
	label: string;
	icon: IconName;
	group?: undefined;
}

export interface SectionHeading {
	group: string;
	id?: undefined;
}

export type SectionItem = SectionEntry | SectionHeading;

const sections: SectionItem[] = [
	{ group: "General" },
	{ id: "profile", label: "User profile", icon: "user" },
	{ id: "appearance", label: "Appearance", icon: "palette" },
	{ id: "agents", label: "Agents", icon: "users" },
	{ id: "nodes", label: "Nodes", icon: "cpu" },
	{ id: "projects", label: "Projects", icon: "folder" },
	{ id: "files", label: "Files", icon: "file" },
	{ id: "environment", label: "Environment variables", icon: "sliders" },
	{ id: "memory", label: "Memory", icon: "brain" },
	{ id: "learning", label: "Learning", icon: "layers" },
	{ id: "notifications", label: "Notifications", icon: "bell" },
	{ id: "crons", label: "Cron jobs", icon: "clock" },
	{ id: "webhooks", label: "Webhooks", icon: "webhook" },
	{ id: "heartbeat", label: "Heartbeat", icon: "heart" },
	{ group: "Security" },
	{ id: "security", label: "Authentication", icon: "key" },
	{ id: "devices", label: "Devices", icon: "smartphone" },
	{ id: "vault", label: "Encryption", icon: "lock" },
	{ id: "ssh", label: "SSH", icon: "server" },
	{ id: "remote-access", label: "Remote access", icon: "globe" },
	{ id: "network-audit", label: "Network audit", icon: "radar" },
	{ id: "sandboxes", label: "Sandboxes", icon: "box" },
	{ group: "Integrations" },
	{ id: "providers", label: "Models and providers", icon: "spark" },
	{ id: "channels", label: "Channels", icon: "send" },
	{ id: "connectors", label: "Connectors", icon: "link" },
	{ id: "mcp", label: "MCP", icon: "plug" },
	{ id: "skills", label: "Skills", icon: "book" },
	{ id: "hooks", label: "Hooks", icon: "hook" },
	{ id: "tools", label: "Tools", icon: "wrench" },
	{ id: "mods", label: "Mods", icon: "puzzle" },
	{ id: "import", label: "Import and export", icon: "import" },
	{ id: "voice", label: "Voice", icon: "mic" },
	{ id: "phone", label: "Phone", icon: "phone" },
	{ group: "System" },
	{ id: "terminal", label: "Terminal", icon: "terminal" },
	{ id: "monitoring", label: "Monitoring", icon: "activity" },
	{ id: "logs", label: "Logs", icon: "scroll" },
	{ id: "instrumentation", label: "Instrumentation", icon: "eye" },
	{ id: "graphql", label: "GraphQL", icon: "graph" },
	{ id: "openai-api", label: "OpenAI-compatible API", icon: "code" },
	{ id: "config", label: "Configuration", icon: "settings" },
];

/** Those of this server, under their group headings. */
export function getVisibleSections(): SectionItem[] {
	const vs = gon.get("vault_status");
	return sections.filter((s) => {
		if (!s.id) return true;
		if (s.id === "graphql" && !gon.get("graphql_enabled")) return false;
		if (s.id === "connectors" && !gon.get("connectors_enabled")) return false;
		if (s.id === "vault" && (!vs || vs === "disabled")) return false;
		return true;
	});
}

export function hasSection(id: string): boolean {
	return getVisibleSections().some((item) => item.id === id);
}

/** Translated label of a nav item or group heading; English stays the fallback. */
export function sectionLabel(
	item: SectionItem,
	translate: (key: string, opts?: Record<string, unknown>) => string = t,
): string {
	if (item.group !== undefined)
		return translate(`settings:nav.groups.${item.group.toLowerCase()}`, { defaultValue: item.group });
	return translate(`settings:nav.items.${item.id}`, { defaultValue: item.label });
}

/** What a section is found by: its address, then its name and keywords in the language of the app and in English. */
export function sectionTexts(section: SectionEntry): string[] {
	const keywords = `settings:nav.keywords.${section.id}`;
	return [section.id, section.label, sectionLabel(section), t(keywords), t(keywords, { lng: "en" })];
}

/** Visible sections that `query` finds, under their group headings. */
export function filterSections(list: SectionItem[], query: string): SectionItem[] {
	if (!query.trim()) return list;
	const out: SectionItem[] = [];
	let heading: SectionHeading | null = null;
	for (const item of list) {
		if (item.group !== undefined) {
			heading = item;
			continue;
		}
		if (!textsMatch(query, sectionTexts(item))) continue;
		if (heading) {
			out.push(heading);
			heading = null;
		}
		out.push(item);
	}
	return out;
}

/** The one that Enter opens: named like the query, before one that is only related to it. */
export function bestSection(shown: SectionItem[], query: string): SectionEntry | undefined {
	const entries = shown.filter((item) => item.id !== undefined);
	return entries.find((entry) => textsMatch(query, [sectionLabel(entry), entry.label])) ?? entries[0];
}
