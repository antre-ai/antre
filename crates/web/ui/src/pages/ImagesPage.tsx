// ── Images page (Preact + Signals) ──────────────────────────

import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { PageHeader } from "../components/ui/Card";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { type Tab, TabBar, TabPanel } from "../components/ui/Tabs";
import { t } from "../i18n";
import { ContainersTab } from "./images/ContainersTab";
import { GeneralTab } from "./images/GeneralTab";
import { DaytonaTab, VercelTab } from "./images/RemoteTabs";
import {
	activeTab,
	blockedWithoutRuntime,
	fetchAvailableBackends,
	fetchContainers,
	fetchDiskUsage,
	fetchImages,
	fetchRemoteBackends,
	fetchSharedHomeConfig,
	resetSandboxPage,
	type SandboxTab,
} from "./images/state";

const PANELS: Record<SandboxTab, () => VNode> = {
	general: GeneralTab,
	vercel: VercelTab,
	daytona: DaytonaTab,
	containers: ContainersTab,
};

function ImagesPage(): VNode {
	useEffect(() => {
		fetchImages();
		fetchContainers();
		fetchDiskUsage();
		fetchSharedHomeConfig();
		fetchRemoteBackends();
		fetchAvailableBackends();
	}, []);

	const tabs: Tab<SandboxTab>[] = [
		{ id: "general", label: t("common:nav.general") },
		{ id: "vercel", label: "Vercel" },
		{ id: "daytona", label: "Daytona" },
		{ id: "containers", label: t("images:tabContainers") },
	];
	const tab = activeTab.value;
	const Panel = PANELS[tab];
	const blocked = blockedWithoutRuntime();
	return (
		<div className="min-h-0 flex-1 overflow-y-auto">
			<Page>
				<PageHeader title={t("images:title")} />
				{blocked ? <Notice tone="warn">{blocked}</Notice> : null}
				<TabBar
					label={t("images:title")}
					idBase="sandboxes"
					tabs={tabs}
					active={tab}
					onChange={(id) => {
						activeTab.value = id;
					}}
				/>
				<TabPanel idBase="sandboxes" tab={tab} className="flex flex-col gap-8">
					<Panel />
				</TabPanel>
			</Page>
		</div>
	);
}

let _imagesContainer: HTMLElement | null = null;

export function initImages(container: HTMLElement): void {
	_imagesContainer = container;
	resetSandboxPage();
	render(<ImagesPage />, container);
}

export function teardownImages(): void {
	if (_imagesContainer) render(null, _imagesContainer);
	_imagesContainer = null;
}
