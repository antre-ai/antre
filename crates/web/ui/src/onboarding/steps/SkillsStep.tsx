// ── Skills step (bundled categories, repositories, ClawHub) ───
//
// Tabbed onboarding step letting users:
// 1. Toggle bundled skill categories
// 2. Install featured or custom GitHub skill repos
// 3. Search and install ClawHub community skills

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { MultiChoiceCards } from "../../components/ui/ChoiceCards";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Field } from "../../components/ui/Field";
import { Input } from "../../components/ui/Input";
import { Avatar, List, ListRow } from "../../components/ui/List";
import { Section } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { ClawHubSection } from "../../pages/skills/ClawHubSection";
import { type BundledCategory, CATEGORY_ICONS, categoryDescription, categoryLabel } from "../../types/skill-source";
import { showToast } from "../../ui";
import { Step, StepActions } from "../shared";

// ── Types ────────────────────────────────────────────────────

interface FeaturedRepo {
	repo: string;
	desc: string;
	hasRecipe?: boolean;
}

interface RepoSummary {
	source: string;
	skill_count: number;
	enabled_count: number;
}

const FEATURED: FeaturedRepo[] = [
	{ repo: "anthropics/skills", desc: "skills:repos.anthropic" },
	{ repo: "vercel-labs/agent-skills", desc: "skills:repos.vercelAgent" },
	{ repo: "vercel-labs/skills", desc: "skills:repos.vercel" },
	{ repo: "garrytan/gbrain", desc: "skills:repos.gbrain", hasRecipe: true },
];

// ── Categories tab ───────────────────────────────────────────

function CategoriesTab(): VNode {
	const [categories, setCategories] = useState<BundledCategory[]>([]);
	const [totalSkills, setTotalSkills] = useState(0);
	const [loading, setLoading] = useState(true);
	/** Names of the categories whose change is being applied. */
	const [pending, setPending] = useState<string[]>([]);
	/** What "all" is being turned into, so that its button keeps the focus meanwhile. */
	const [bulk, setBulk] = useState<boolean | null>(null);

	useEffect(() => {
		sendRpc("skills.bundled.categories", {}).then((res) => {
			if (res?.ok) {
				const payload = res.payload as { categories?: BundledCategory[]; total_skills?: number };
				setCategories(payload.categories || []);
				setTotalSkills(payload.total_skills || 0);
			}
			setLoading(false);
		});
	}, []);

	function setEnabled(targets: BundledCategory[], enabled: boolean): Promise<void> {
		const names = targets.map((category) => category.name);
		setPending((prev) => [...prev, ...names]);
		return Promise.all(
			names.map((name) =>
				sendRpc("skills.bundled.toggle_category", { category: name, enabled }).then((res) => ({ name, ok: !!res?.ok })),
			),
		).then((results) => {
			setPending((prev) => prev.filter((name) => !names.includes(name)));
			const succeeded = new Set(results.filter((r) => r.ok).map((r) => r.name));
			if (succeeded.size > 0) {
				setCategories((prev) => prev.map((c) => (succeeded.has(c.name) ? { ...c, enabled } : c)));
			}
			const refused = names.filter((name) => !succeeded.has(name)).map(categoryLabel);
			if (refused.length > 0) {
				const key = enabled ? "onboarding:skills.enableFailed" : "onboarding:skills.disableFailed";
				showToast(t(key, { names: refused.join(", ") }), "error");
			}
		});
	}

	function bulkToggle(enabled: boolean): void {
		const targets = categories.filter((c) => c.enabled !== enabled);
		if (!targets.length) return;
		setBulk(enabled);
		void setEnabled(targets, enabled).then(() => setBulk(null));
	}

	const enabledCount = categories.filter((c) => c.enabled).length;
	const enabledSkillCount = categories.filter((c) => c.enabled).reduce((sum, c) => sum + c.count, 0);

	if (loading) return <Loading block />;

	return (
		<>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-caption text-ink-muted">
					{t("onboarding:skills.enabledSummary", {
						categories: enabledCount,
						totalCategories: categories.length,
						skills: enabledSkillCount,
						totalSkills,
					})}
				</span>
				<Actions>
					<Button
						size="sm"
						busy={bulk === true}
						disabled={pending.length > 0 && bulk !== true}
						onClick={() => bulkToggle(true)}
					>
						{t("onboarding:skills.enableAll")}
					</Button>
					<Button
						size="sm"
						busy={bulk === false}
						disabled={pending.length > 0 && bulk !== false}
						onClick={() => bulkToggle(false)}
					>
						{t("onboarding:skills.disableAll")}
					</Button>
				</Actions>
			</div>

			<MultiChoiceCards
				label={t("onboarding:skills.tabCategories")}
				values={categories.filter((category) => category.enabled).map((category) => category.name)}
				onChange={(_values, toggled) => {
					const category = categories.find((each) => each.name === toggled);
					if (category) setEnabled([category], !category.enabled);
				}}
				options={categories.map((category) => {
					const emoji = CATEGORY_ICONS[category.name];
					return {
						value: category.name,
						title: `${categoryLabel(category.name)} (${category.count})`,
						meta: categoryDescription(category.name),
						icon: emoji ? <Avatar size="sm">{emoji}</Avatar> : "box",
						busy: pending.includes(category.name),
					};
				})}
			/>
		</>
	);
}

// ── Repositories tab ─────────────────────────────────────────

const REPOSITORY_ID = "onboarding-skill-repository";

function RepositoriesTab(): VNode {
	const installedRepos = useSignal<RepoSummary[]>([]);
	const installingRepo = useSignal<string | null>(null);
	const [source, setSource] = useState("");
	const [sourceMissing, setSourceMissing] = useState(false);

	useEffect(() => {
		fetchRepos();
	}, []);

	function fetchRepos(): void {
		fetch("/api/skills")
			.then((r) => r.json())
			.then((data) => {
				if (data.repos) installedRepos.value = data.repos;
			})
			.catch(console.error);
	}

	function isInstalled(source: string): boolean {
		return installedRepos.value.some((r) => r.source === source);
	}

	async function installRepo(source: string): Promise<void> {
		installingRepo.value = source;
		const res = await sendRpc("skills.install", { source });
		installingRepo.value = null;
		if (res?.ok) {
			showToast(t("onboarding:skills.installed", { source }), "success");
			setSource((typed) => (typed.trim() === source ? "" : typed));
			fetchRepos();
		} else {
			showToast(
				t("skills:failedGeneric", { error: res?.error?.message || t("onboarding:skills.unknownError") }),
				"error",
			);
		}
	}

	function installCustom(event: Event): void {
		event.preventDefault();
		if (installingRepo.value !== null) return;
		const typed = source.trim();
		setSourceMissing(!typed);
		if (typed) installRepo(typed);
		else document.getElementById(REPOSITORY_ID)?.focus();
	}

	function orgAvatarUrl(source: string): string {
		const org = source.split("/")[0];
		return `https://github.com/${org}.png?size=48`;
	}

	return (
		<>
			<form onSubmit={installCustom}>
				<Field
					id={REPOSITORY_ID}
					label={t("onboarding:skills.repository")}
					hint={t("onboarding:skills.repositoryHint")}
					error={sourceMissing ? t("onboarding:skills.repositoryRequired") : null}
				>
					<div className="flex gap-2">
						<Input
							className="flex-1"
							mono
							autoCapitalize="off"
							spellcheck={false}
							placeholder="anthropics/skills"
							value={source}
							onInput={(value) => {
								setSource(value);
								setSourceMissing(false);
							}}
						/>
						<Button type="submit" busy={installingRepo.value !== null}>
							{installingRepo.value === null ? t("skills:install") : t("skills:installing")}
						</Button>
					</div>
				</Field>
			</form>

			<Section title={t("skills:featuredTitle")}>
				<List label={t("skills:featuredTitle")}>
					{FEATURED.map((f) => {
						const busy = installingRepo.value === f.repo;
						return (
							<ListRow
								key={f.repo}
								leading={<img src={orgAvatarUrl(f.repo)} alt="" className="size-6 rounded-corner-s" />}
								title={
									<ExternalLink href={`https://github.com/${f.repo}`}>
										<span className="font-code">{f.repo}</span>
									</ExternalLink>
								}
								meta={t(f.desc)}
								actions={
									isInstalled(f.repo) ? (
										<Badge tone="ok">{t("skills:installedBadge")}</Badge>
									) : (
										<Button size="sm" busy={busy} onClick={() => installRepo(f.repo).catch(console.error)}>
											{busy ? t("skills:installing") : t("skills:install")}
										</Button>
									)
								}
							/>
						);
					})}
				</List>
			</Section>
		</>
	);
}

// ── Main SkillsStep ──────────────────────────────────────────

type SkillTab = "categories" | "repositories" | "clawhub";

export function SkillsStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const [activeTab, setActiveTab] = useState<SkillTab>("categories");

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
				{activeTab === "categories" && <CategoriesTab />}
				{activeTab === "repositories" && <RepositoriesTab />}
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
