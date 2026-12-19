// ── Skills page: enabled skills, categories, ClawHub, repositories ──

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { ExternalLink } from "../components/ui/ExternalLink";
import { Page } from "../components/ui/Page";
import { type Tab, TabBar, TabPanel } from "../components/ui/Tabs";
import { onEvent } from "../events";
import { t } from "../i18n";
import { registerPage } from "../router";
import { routes } from "../routes";
import { CategoriesTab } from "./skills/CategoriesTab";
import { ClawHubSection } from "./skills/ClawHubSection";
import { EnabledSkills } from "./skills/EnabledSkills";
import { InvalidSkills } from "./skills/InvalidSkills";
import { RepositoriesTab } from "./skills/RepositoriesTab";
import {
	bundledCategories,
	emergencyDisableAllSkills,
	enabledSkills,
	fetchAll,
	fetchBundledCategories,
	invalidSkills,
	repos,
	startInstallProgress,
	stopInstallProgress,
} from "./skills/store";

const SKILL_GUIDE = "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview";

type SkillsTab = "skills" | "categories" | "clawhub" | "repositories";

const activeTab = signal<SkillsTab>("skills");

interface InstallEvent {
	op_id?: string;
	phase?: string;
	source?: string;
}

function followInstall(payload: unknown): void {
	const { op_id: id, phase, source } = payload as InstallEvent;
	if (!id) return;
	if (phase === "start") startInstallProgress(id, source || "repository");
	else if (phase === "done" || phase === "error") stopInstallProgress(id);
}

function tabs(): Tab<SkillsTab>[] {
	const categories = bundledCategories.value ?? [];
	const on = categories.filter((category) => category.enabled).length;
	return [
		{ id: "skills", label: t("skills:title"), count: enabledSkills.value.length || undefined },
		{
			id: "categories",
			label: t("onboarding:skills.tabCategories"),
			count: categories.length ? `${on}/${categories.length}` : undefined,
		},
		{ id: "clawhub", label: "ClawHub" },
		{ id: "repositories", label: t("onboarding:skills.tabRepositories"), count: repos.value.length || undefined },
	];
}

function SkillsPageComponent(): VNode {
	useEffect(() => {
		fetchAll();
		fetchBundledCategories();
		return onEvent("skills.install.progress", followInstall);
	}, []);
	const tab = activeTab.value;
	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("skills:title")}
					subtitle={
						<>
							{t("skills:skillMdBased")} <ExternalLink href={SKILL_GUIDE}>{t("skills:howToWriteSkill")}</ExternalLink>
						</>
					}
					actions={
						<>
							<Button onClick={fetchAll}>{t("skills:refresh")}</Button>
							<Button variant="danger" onClick={() => void emergencyDisableAllSkills()}>
								{t("skills:emergencyDisable")}
							</Button>
						</>
					}
				/>
				<TabBar
					idBase="skills"
					label={t("skills:title")}
					tabs={tabs()}
					active={tab}
					onChange={(id) => {
						activeTab.value = id;
					}}
				/>
				<TabPanel idBase="skills" tab={tab} className="flex flex-col gap-6">
					{tab === "skills" ? (
						<>
							<InvalidSkills skills={invalidSkills.value} />
							<EnabledSkills />
						</>
					) : null}
					{tab === "categories" ? <CategoriesTab /> : null}
					{tab === "clawhub" ? <ClawHubSection onChanged={fetchAll} /> : null}
					{tab === "repositories" ? <RepositoriesTab /> : null}
				</TabPanel>
			</Page>
		</div>
	);
}

let skillsContainer: HTMLElement | null = null;

export function initSkills(container: HTMLElement): void {
	skillsContainer = container;
	container.style.cssText = "flex-direction:column;padding:0;overflow:hidden;";
	render(<SkillsPageComponent />, container);
}

export function teardownSkills(): void {
	if (skillsContainer) render(null, skillsContainer);
	skillsContainer = null;
}

registerPage(routes.skills!, initSkills, teardownSkills);
