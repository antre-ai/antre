// ── Tabbed import step for onboarding ────────────────────────
//
// Wraps all detected import sources (OpenClaw, Claude Code, Codex, Hermes)
// behind a tab bar, reusing the settings import section components.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import type { IconName } from "../../components/ui/Icon";
import { Loading } from "../../components/ui/States";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { get as getGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { ClaudeImportSection } from "../../pages/sections/ClaudeImportSection";
import { CodexImportSection } from "../../pages/sections/CodexImportSection";
import { HermesImportSection } from "../../pages/sections/HermesImportSection";
import { OpenClawImportSection } from "../../pages/sections/OpenClawImportSection";
import { ensureWsConnected, Step, StepActions } from "../shared";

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

/** Build tab definitions at render time so getGon() reads current state. */
function getAllTabs(): ImportTabDef[] {
	return [
		{
			id: "openclaw",
			label: "OpenClaw",
			icon: "import",
			detected: getGon("openclaw_detected") === true,
			detectRpc: "openclaw.scan",
			countFn: countOpenClaw,
		},
		{
			id: "claude",
			label: "Claude Code",
			icon: "terminal",
			detected: getGon("claude_detected") === true,
			detectRpc: "claude.detect",
			countFn: countClaude,
		},
		{
			id: "codex",
			label: "Codex CLI",
			icon: "code",
			detected: getGon("codex_detected") === true,
			detectRpc: "codex.detect",
			countFn: countCodex,
		},
		{
			id: "hermes",
			label: "Hermes",
			icon: "globe",
			detected: getGon("hermes_detected") === true,
			detectRpc: "hermes.detect",
			countFn: countHermes,
		},
	];
}

export function ImportStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const detectedTabs = getAllTabs().filter((tab) => tab.detected);
	const [activeTab, setActiveTab] = useState(detectedTabs[0]?.id || "openclaw");
	const [wsReady, setWsReady] = useState(false);
	const [badges, setBadges] = useState<Record<string, number>>({});

	// The import sections call the server as soon as they are drawn.
	useEffect(() => {
		let cancelled = false;
		ensureWsConnected();
		sendRpc("openclaw.scan", {}, { waitForConnection: true }).then(() => {
			if (!cancelled) setWsReady(true);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	// Fetch item counts for badges once WS is ready
	useEffect(() => {
		if (!wsReady) return;
		for (const tab of detectedTabs) {
			sendRpc(tab.detectRpc, {}).then((res: { ok?: boolean; payload?: unknown }) => {
				if (res?.ok && res.payload) {
					const count = tab.countFn(res.payload as Record<string, unknown>);
					if (count > 0) {
						setBadges((prev) => ({ ...prev, [tab.id]: count }));
					}
				}
			});
		}
	}, [wsReady]);

	if (!wsReady) return <Loading block label={t("common:status.connecting")} />;

	return (
		<Step title={t("onboarding:import.title")} description={t("onboarding:import.description")}>
			{detectedTabs.length > 1 ? (
				<TabBar
					label={t("onboarding:import.title")}
					idBase="import-source"
					tabs={detectedTabs.map((tab) => ({ id: tab.id, label: tab.label, icon: tab.icon, count: badges[tab.id] }))}
					active={activeTab}
					onChange={setActiveTab}
				/>
			) : null}
			{detectedTabs.length > 1 ? (
				<TabPanel idBase="import-source" tab={activeTab}>
					{renderTab(activeTab)}
				</TabPanel>
			) : (
				renderTab(activeTab)
			)}
			<StepActions onBack={onBack} onSkip={onNext}>
				<Button variant="primary" size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}

function renderTab(id: string): VNode | null {
	switch (id) {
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
