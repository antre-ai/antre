// ── Settings › Learning: review, history, skills and settings ─

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { PageHeader } from "../../../components/ui/Card";
import { Page } from "../../../components/ui/Page";
import { TabBar, TabPanel } from "../../../components/ui/Tabs";
import { useTranslation } from "../../../i18n";
import { settingsPath } from "../../../routes";
import { learningPendingCount } from "../../../stores/learning-store";
import { HistoryTab } from "./HistoryTab";
import { LearningSettingsTab } from "./LearningSettingsTab";
import { ReviewTab } from "./ReviewTab";
import { SkillsTab } from "./SkillsTab";

const TABS = ["review", "history", "skills", "settings"] as const;
type TabId = (typeof TABS)[number];

function tabFrom(subPath: string): TabId {
	const first = subPath.split("/")[0] as TabId;
	return TABS.includes(first) ? first : "review";
}

interface LearningSectionProps {
	subPath: string;
}

export function LearningSection({ subPath }: LearningSectionProps): VNode {
	const { t } = useTranslation("learning");
	const [tab, setTab] = useState<TabId>(tabFrom(subPath));
	const [skillFilter, setSkillFilter] = useState<string | null>(null);
	const pending = learningPendingCount.value;

	useEffect(() => setTab(tabFrom(subPath)), [subPath]);

	const open = (next: TabId) => {
		setTab(next);
		if (next !== "history") setSkillFilter(null);
		// Tabs live in this component; replacing the URL keeps them linkable
		// without remounting the settings page and losing the skill filter.
		history.replaceState(
			null,
			"",
			next === "review" ? settingsPath("learning") : `${settingsPath("learning")}/${next}`,
		);
	};

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page width={tab === "settings" ? "narrow" : "normal"}>
				<PageHeader title={t("title")} subtitle={t("subtitle")} />
				<TabBar
					label={t("title")}
					idBase="learning"
					tabs={[
						{ id: "review", label: t("tabs.review"), count: pending || undefined },
						{ id: "history", label: t("tabs.history") },
						{ id: "skills", label: t("tabs.skills") },
						{ id: "settings", label: t("tabs.settings") },
					]}
					active={tab}
					onChange={open}
				/>
				<TabPanel idBase="learning" tab={tab} tabIndex={-1} className="outline-none">
					{tab === "review" ? <ReviewTab /> : null}
					{tab === "history" ? <HistoryTab skill={skillFilter} onClearSkill={() => setSkillFilter(null)} /> : null}
					{tab === "skills" ? (
						<SkillsTab
							onShowHistory={(skill) => {
								open("history");
								setSkillFilter(skill);
							}}
						/>
					) : null}
					{tab === "settings" ? <LearningSettingsTab /> : null}
				</TabPanel>
			</Page>
		</div>
	);
}
