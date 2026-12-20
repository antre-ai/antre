// ── Tabbed import step for onboarding ────────────────────────
//
// Wraps all detected import sources (OpenClaw, Claude Code, Codex, Hermes)
// behind a tab bar, reusing the settings import section components.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Loading } from "../../components/ui/States";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useImportTools } from "../../pages/sections/import-tools";
import { ensureWsConnected, Step, StepActions } from "../shared";

export function ImportStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const [wsReady, setWsReady] = useState(false);
	const tools = useImportTools(wsReady);
	const [activeTab, setActiveTab] = useState(tools[0]?.id ?? "");
	const Section = tools.find((tool) => tool.id === activeTab)?.Section;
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

	if (!wsReady) return <Loading block label={t("common:status.connecting")} />;

	return (
		<Step title={t("onboarding:import.title")} description={t("onboarding:import.description")}>
			{tools.length > 1 && Section ? (
				<>
					<TabBar
						label={t("onboarding:import.title")}
						idBase="import-source"
						tabs={tools}
						active={activeTab}
						onChange={setActiveTab}
					/>
					<TabPanel idBase="import-source" tab={activeTab}>
						<Section />
					</TabPanel>
				</>
			) : (
				Section && <Section />
			)}
			<StepActions onBack={onBack}>
				<Button variant="primary" size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
