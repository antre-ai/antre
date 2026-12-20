// ── Skills step (bundled categories, repositories, ClawHub) ───
//
// Tabbed onboarding step letting users:
// 1. Toggle bundled skill categories
// 2. Install featured or custom GitHub skill repos
// 3. Search and install ClawHub community skills

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { AddRepositories } from "../../pages/skills/AddRepositories";
import { CategoriesTab } from "../../pages/skills/CategoriesTab";
import { ClawHubSection } from "../../pages/skills/ClawHubSection";
import { fetchAll, fetchBundledCategories } from "../../pages/skills/store";
import { Step, StepActions } from "../shared";

type SkillTab = "categories" | "repositories" | "clawhub";

export function SkillsStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const [activeTab, setActiveTab] = useState<SkillTab>("categories");

	useEffect(() => {
		fetchAll();
		fetchBundledCategories();
	}, []);

	return (
		<Step title={t("onboarding:skills.title")} description={t("onboarding:skills.description")}>
			<TabBar<SkillTab>
				label={t("onboarding:skills.title")}
				idBase="skills-step"
				tabs={[
					{ id: "categories", label: t("onboarding:skills.tabCategories") },
					{ id: "repositories", label: t("onboarding:skills.tabRepositories") },
					{ id: "clawhub", label: "ClawHub" },
				]}
				active={activeTab}
				onChange={setActiveTab}
			/>
			<TabPanel idBase="skills-step" tab={activeTab} className="flex flex-col gap-4">
				{activeTab === "categories" && <CategoriesTab setup />}
				{activeTab === "repositories" && <AddRepositories />}
				{activeTab === "clawhub" && <ClawHubSection />}
			</TabPanel>
			<StepActions onBack={onBack}>
				<Button variant="primary" size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
