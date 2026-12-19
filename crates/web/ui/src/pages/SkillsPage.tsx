// ── Skills page: skills, categories, ClawHub, repositories ───

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { ExternalLink } from "../components/ui/ExternalLink";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { type Tab, TabBar, TabPanel } from "../components/ui/Tabs";
import { onEvent } from "../events";
import { t } from "../i18n";
import { useFailure } from "../outcomes";
import { registerPage } from "../router";
import { routes } from "../routes";
import { CategoriesTab } from "./skills/CategoriesTab";
import { ClawHubSection } from "./skills/ClawHubSection";
import { InvalidSkills } from "./skills/InvalidSkills";
import { LoadFailure } from "./skills/LoadFailure";
import { RepositoriesTab } from "./skills/RepositoriesTab";
import { SkillList } from "./skills/SkillList";
import {
	bundledCategories,
	emergencyDisableAllSkills,
	fetchAll,
	fetchBundledCategories,
	invalidSkills,
	isOff,
	repos,
	skills,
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

function onOutOf(on: number, total: number): string | undefined {
	return total ? `${on}/${total}` : undefined;
}

function tabs(): Tab<SkillsTab>[] {
	const categories = bundledCategories.value ?? [];
	const total = skills.value.length;
	const on = skills.value.filter((skill) => !isOff(skill)).length;
	return [
		{
			id: "skills",
			label: t("skills:title"),
			count: on < total ? onOutOf(on, total) : total || undefined,
		},
		{
			id: "categories",
			label: t("onboarding:skills.tabCategories"),
			count: onOutOf(categories.filter((category) => category.enabled).length, categories.length),
		},
		{ id: "clawhub", label: "ClawHub" },
		{ id: "repositories", label: t("onboarding:skills.tabRepositories"), count: repos.value.length || undefined },
	];
}

function refresh(): void {
	fetchAll();
	fetchBundledCategories();
}

function SkillsPageComponent(): VNode {
	const [failure, setFailure] = useFailure();
	useEffect(() => {
		refresh();
		return onEvent("skills.install.progress", followInstall);
	}, []);

	async function disableAll(): Promise<void> {
		setFailure(null);
		setFailure(await emergencyDisableAllSkills());
	}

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
							<Button onClick={refresh}>{t("skills:refresh")}</Button>
							<Button variant="danger" onClick={() => void disableAll()}>
								{t("skills:emergencyDisable")}
							</Button>
						</>
					}
				/>
				{failure ? (
					<Notice tone="error" onDismiss={() => setFailure(null)}>
						{failure}
					</Notice>
				) : null}
				<TabBar
					idBase="skills"
					label={t("skills:title")}
					tabs={tabs()}
					active={tab}
					onChange={(id) => {
						activeTab.value = id;
					}}
				/>
				<TabPanel idBase="skills" tab={tab} tabIndex={-1} className="flex flex-col gap-6 outline-none">
					{tab === "skills" ? (
						<>
							<LoadFailure />
							<InvalidSkills skills={invalidSkills.value} />
							<SkillList />
						</>
					) : null}
					{tab === "categories" ? <CategoriesTab /> : null}
					{tab === "clawhub" ? <ClawHubSection /> : null}
					{tab === "repositories" ? (
						<>
							<LoadFailure />
							<RepositoriesTab />
						</>
					) : null}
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
