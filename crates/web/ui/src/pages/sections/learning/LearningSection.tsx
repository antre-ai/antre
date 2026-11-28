// ── Settings › Learning: review, history, skills and settings ─

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SectionHeading, TabBar } from "../../../components/forms";
import { useTranslation } from "../../../i18n";
import { settingsPath } from "../../../routes";
import { learningPendingCount } from "../../../stores/learning-store";
import { ConfirmDialog } from "../../../ui";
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
		<div className="learning-section flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("title")} subtitle={t("subtitle")} />
			<TabBar
				tabs={[
					{ id: "review", label: t("tabs.review"), badge: pending ? pending : undefined },
					{ id: "history", label: t("tabs.history") },
					{ id: "skills", label: t("tabs.skills") },
					{ id: "settings", label: t("tabs.settings") },
				]}
				active={tab}
				onChange={(id) => open(id as TabId)}
				className="learning-tabs flex border-b border-[var(--border)] text-xs overflow-x-auto"
			/>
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
			<ConfirmDialog />
		</div>
	);
}
