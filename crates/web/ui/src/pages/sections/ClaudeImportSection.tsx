import type { VNode } from "preact";
import { formatList } from "../../format";
import { t } from "../../i18n";
import { ImportSource } from "./ImportSource";

interface ClaudeScan {
	detected?: boolean;
	has_mcp_servers?: boolean;
	has_desktop_config?: boolean;
	skills_count?: number;
	commands_count?: number;
	has_memory?: boolean;
}

function skillsDetail(scan: ClaudeScan): string {
	const parts: string[] = [];
	if (scan.skills_count) parts.push(t("settings:importer.skillsCount", { count: scan.skills_count }));
	if (scan.commands_count) parts.push(t("settings:importer.commandsCount", { count: scan.commands_count }));
	return formatList(parts);
}

/** Claude Code and Claude Desktop. */
export function ClaudeImportSection(): VNode {
	return (
		<ImportSource<ClaudeScan, "mcp_servers" | "skills" | "memory">
			product="Claude Code"
			detectMethod="claude.detect"
			importMethod="claude.import"
			intro={() => t("settings:importer.introClaude")}
			choices={(scan) => [
				{
					key: "mcp_servers",
					title: t("settings:importer.cat.mcpServers"),
					icon: "server",
					available: !!scan.has_mcp_servers,
					detail: t(scan.has_desktop_config ? "settings:importer.fromClaudeDesktop" : "settings:importer.fromClaude"),
				},
				{
					key: "skills",
					title: t("settings:importer.cat.skills"),
					icon: "spark",
					available: (scan.skills_count || 0) + (scan.commands_count || 0) > 0,
					detail: skillsDetail(scan),
				},
				{
					key: "memory",
					title: t("settings:importer.cat.memory"),
					icon: "brain",
					available: !!scan.has_memory,
					detail: "CLAUDE.md",
				},
			]}
		/>
	);
}
