// Backup and restore of Antre's own data, and one tab per other tool found on this machine.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { IconName } from "../../components/ui/Icon";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcResponse } from "./_shared";
import { AntreDataSection } from "./AntreDataSection";
import { ClaudeImportSection } from "./ClaudeImportSection";
import { CodexImportSection } from "./CodexImportSection";
import { HermesImportSection } from "./HermesImportSection";
import { OpenClawImportSection } from "./OpenClawImportSection";
import { SectionPage } from "./SectionPage";

interface ImportTabDef {
	id: string;
	label: string;
	icon: IconName;
	detected: boolean;
	detectRpc: string;
	countFn: (payload: Record<string, unknown>) => number;
}

function countOpenClaw(p: Record<string, unknown>): number {
	let n = 0;
	if (p.identity_available) n++;
	if (p.providers_available) n++;
	n += Number(p.skills_count) || 0;
	if (p.memory_available) n++;
	if (p.channels_available) n++;
	n += Number(p.sessions_count) || 0;
	return n;
}

function countClaude(p: Record<string, unknown>): number {
	let n = 0;
	if (p.has_mcp_servers) n++;
	n += (Number(p.skills_count) || 0) + (Number(p.commands_count) || 0);
	if (p.has_memory) n++;
	return n;
}

function countCodex(p: Record<string, unknown>): number {
	let n = Number(p.mcp_servers_count) || 0;
	if (p.has_memory) n++;
	return n;
}

function countHermes(p: Record<string, unknown>): number {
	let n = Number(p.credentials_count) || 0;
	n += Number(p.skills_count) || 0;
	const memFiles = p.memory_files;
	if (Array.isArray(memFiles)) n += memFiles.length;
	else if (p.has_memory) n++;
	return n;
}

/** Build tab definitions at render time so gon.get() reads current state. */
function getAllTabs(): ImportTabDef[] {
	return [
		{
			id: "openclaw",
			label: "OpenClaw",
			icon: "agent",
			detected: gon.get("openclaw_detected") === true,
			detectRpc: "openclaw.scan",
			countFn: countOpenClaw,
		},
		{
			id: "claude",
			label: "Claude Code",
			icon: "terminal",
			detected: gon.get("claude_detected") === true,
			detectRpc: "claude.detect",
			countFn: countClaude,
		},
		{
			id: "codex",
			label: "Codex CLI",
			icon: "code",
			detected: gon.get("codex_detected") === true,
			detectRpc: "codex.detect",
			countFn: countCodex,
		},
		{
			id: "hermes",
			label: "Hermes",
			icon: "globe",
			detected: gon.get("hermes_detected") === true,
			detectRpc: "hermes.detect",
			countFn: countHermes,
		},
	];
}

export function ImportSection(): VNode {
	const detectedTabs = getAllTabs().filter((tab) => tab.detected);
	const [activeTab, setActiveTab] = useState("antre");
	const [counts, setCounts] = useState<Record<string, number>>({});

	useEffect(() => {
		for (const tab of detectedTabs) {
			sendRpc(tab.detectRpc, {}).then((res: RpcResponse) => {
				if (res?.ok && res.payload) {
					const count = tab.countFn(res.payload as Record<string, unknown>);
					if (count > 0) {
						setCounts((prev) => ({ ...prev, [tab.id]: count }));
					}
				}
			});
		}
	}, []);

	const title = t("settings:nav.items.import");
	if (detectedTabs.length === 0) {
		return (
			<SectionPage title={title} width="narrow">
				<AntreDataSection />
			</SectionPage>
		);
	}

	return (
		<SectionPage title={title} width="narrow">
			<TabBar
				label={title}
				idBase="import"
				tabs={[
					{ id: "antre", label: "Antre", icon: "download" },
					...detectedTabs.map((tab) => ({ id: tab.id, label: tab.label, icon: tab.icon, count: counts[tab.id] })),
				]}
				active={activeTab}
				onChange={setActiveTab}
			/>
			<TabPanel key={activeTab} idBase="import" tab={activeTab}>
				{renderTab(activeTab)}
			</TabPanel>
		</SectionPage>
	);
}

function renderTab(id: string): VNode | null {
	switch (id) {
		case "antre":
			return <AntreDataSection />;
		case "openclaw":
			return <OpenClawImportSection />;
		case "claude":
			return <ClaudeImportSection />;
		case "codex":
			return <CodexImportSection />;
		case "hermes":
			return <HermesImportSection />;
		default:
			return null;
	}
}
