import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { t } from "../../i18n";
import { ImportSource } from "./ImportSource";

interface CodexScan {
	detected?: boolean;
	home_dir?: string;
	has_mcp_servers?: boolean;
	mcp_servers_count?: number;
	has_memory?: boolean;
}

export function CodexImportSection(): VNode {
	return (
		<ImportSource<CodexScan, "mcp_servers" | "memory">
			product="Codex CLI"
			detectMethod="codex.detect"
			importMethod="codex.import"
			intro={(scan) => (
				<RichText text={t("settings:importer.introAt", { product: "Codex CLI", path: scan.home_dir })} />
			)}
			choices={(scan) => [
				{
					key: "mcp_servers",
					title: t("settings:importer.cat.mcpServers"),
					icon: "server",
					available: !!scan.has_mcp_servers,
					detail: scan.mcp_servers_count
						? t("settings:importer.serversCount", { count: scan.mcp_servers_count })
						: undefined,
				},
				{
					key: "memory",
					title: t("settings:importer.cat.instructions"),
					icon: "file",
					available: !!scan.has_memory,
					detail: "instructions.md",
				},
			]}
		/>
	);
}
