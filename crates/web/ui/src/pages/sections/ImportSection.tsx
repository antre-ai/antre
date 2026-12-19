// Backup and restore of Antre's own data, and one tab per other tool found on this machine.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Page } from "../../components/ui/Page";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { AntreDataSection } from "./AntreDataSection";
import { useImportTools } from "./import-tools";

export function ImportSection(): VNode {
	const tools = useImportTools();
	const [activeTab, setActiveTab] = useState("antre");
	const Section = tools.find((tool) => tool.id === activeTab)?.Section ?? AntreDataSection;
	const title = t("settings:nav.items.import");
	if (tools.length === 0) {
		return (
			<Page scrolls title={title} width="narrow">
				<AntreDataSection />
			</Page>
		);
	}

	return (
		<Page scrolls title={title} width="narrow">
			<TabBar
				label={title}
				idBase="import"
				tabs={[{ id: "antre", label: "Antre", icon: "download" }, ...tools]}
				active={activeTab}
				onChange={setActiveTab}
			/>
			<TabPanel key={activeTab} idBase="import" tab={activeTab}>
				<Section />
			</TabPanel>
		</Page>
	);
}
