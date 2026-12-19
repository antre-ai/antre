// The other tools whose data Antre imports, on their settings page and in the first setup.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Tab } from "../../components/ui/Tabs";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { ClaudeImportSection } from "./ClaudeImportSection";
import { CodexImportSection } from "./CodexImportSection";
import { HermesImportSection } from "./HermesImportSection";
import { OpenClawImportSection } from "./OpenClawImportSection";

type Found = Record<string, unknown>;

interface ImportTool extends Tab {
	found: "openclaw_detected" | "claude_detected" | "codex_detected" | "hermes_detected";
	detectRpc: string;
	/** How many things there are to import. */
	countOf: (found: Found) => number;
	Section: () => VNode;
}

function sum(...parts: unknown[]): number {
	return parts.reduce<number>((total, part) => total + (Number(part) || 0), 0);
}

const TOOLS: ReadonlyArray<ImportTool> = [
	{
		id: "openclaw",
		label: "OpenClaw",
		icon: "agent",
		found: "openclaw_detected",
		detectRpc: "openclaw.scan",
		countOf: (found) =>
			sum(
				!!found.identity_available,
				!!found.providers_available,
				found.skills_count,
				!!found.memory_available,
				!!found.channels_available,
				found.sessions_count,
			),
		Section: OpenClawImportSection,
	},
	{
		id: "claude",
		label: "Claude Code",
		icon: "terminal",
		found: "claude_detected",
		detectRpc: "claude.detect",
		countOf: (found) => sum(!!found.has_mcp_servers, found.skills_count, found.commands_count, !!found.has_memory),
		Section: ClaudeImportSection,
	},
	{
		id: "codex",
		label: "Codex CLI",
		icon: "code",
		found: "codex_detected",
		detectRpc: "codex.detect",
		countOf: (found) => sum(found.mcp_servers_count, !!found.has_memory),
		Section: CodexImportSection,
	},
	{
		id: "hermes",
		label: "Hermes",
		icon: "globe",
		found: "hermes_detected",
		detectRpc: "hermes.detect",
		countOf: ({ credentials_count, skills_count, memory_files, has_memory }) =>
			sum(credentials_count, skills_count, Array.isArray(memory_files) ? memory_files.length : !!has_memory),
		Section: HermesImportSection,
	},
];

/** The tools found on this machine, as tabs with how much each has, once the server is `ready` to say it. */
export function useImportTools(ready = true): ImportTool[] {
	const [counts, setCounts] = useState<Record<string, number>>({});
	const tools = TOOLS.filter((tool) => gon.get(tool.found) === true);
	useEffect(() => {
		if (!ready) return;
		for (const { id, detectRpc, countOf } of tools) {
			void sendRpc<Found>(detectRpc, {}).then((res) => {
				const count = res?.ok && res.payload ? countOf(res.payload) : 0;
				if (count > 0) setCounts((current) => ({ ...current, [id]: count }));
			});
		}
	}, [ready]);
	return tools.map((tool) => ({ ...tool, count: counts[tool.id] }));
}
