// ── Repositories of skills: install, suggested, installed ────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import { useFocusAfterRemoval } from "./focus-after-removal";
import { RepoRow } from "./RepoRow";
import { repoAvatarUrl, repoHref } from "./repo-links";
import { installProgresses, installRepo, repos } from "./store";

interface FeaturedRepo {
	repo: string;
	/** Key of the text that says what is in it. */
	about: string;
	hasRecipe?: boolean;
}

const FEATURED: FeaturedRepo[] = [
	{ repo: "anthropics/skills", about: "skills:repos.anthropic" },
	{ repo: "vercel-labs/agent-skills", about: "skills:repos.vercelAgent" },
	{ repo: "vercel-labs/skills", about: "skills:repos.vercel" },
	{ repo: "garrytan/gbrain", about: "skills:repos.gbrain", hasRecipe: true },
];

/** Some repositories come with steps to follow once they are installed. */
async function announceRecipe(source: string): Promise<void> {
	const res = await sendRpc<{ found?: boolean; recipe?: { title?: string; instructions?: string } }>("skills.recipe", {
		source,
	});
	const recipe = res?.ok && res.payload?.found ? res.payload.recipe : undefined;
	if (!recipe?.instructions) return;
	showToast(
		t("skills:recipeHint", {
			title: recipe.title || t("skills:setupAvailable"),
			name: source.split("/").pop() || source,
		}),
		"success",
	);
}

function InstallForm(): VNode {
	const source = useSignal("");
	const installing = useSignal(false);

	async function install(): Promise<void> {
		const wanted = source.value.trim();
		if (!wanted || installing.value) return;
		installing.value = true;
		await installRepo(wanted);
		installing.value = false;
		source.value = "";
	}

	return (
		<form
			className="flex items-end gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				void install();
			}}
		>
			<TextField
				className="min-w-0 flex-1"
				label={t("skills:installLabel")}
				placeholder={t("skills:installPlaceholder")}
				mono
				value={source.value}
				onInput={(value) => {
					source.value = value;
				}}
			/>
			<Button type="submit" variant="primary" busy={installing.value}>
				{t("skills:install")}
			</Button>
		</form>
	);
}

function FeaturedRow({ featured }: { featured: FeaturedRepo }): VNode {
	const { repo, about, hasRecipe } = featured;
	const installing = useSignal(false);
	const installed = repos.value.some((other) => other.source === repo);

	async function install(): Promise<void> {
		installing.value = true;
		await installRepo(repo);
		installing.value = false;
		if (hasRecipe) await announceRecipe(repo);
	}

	return (
		<ListRow
			leading={<img src={repoAvatarUrl(repo)} alt="" className="size-8 rounded-corner-m" />}
			title={
				<ExternalLink href={repoHref(repo)} className="font-code">
					{repo}
				</ExternalLink>
			}
			meta={t(about)}
			badges={installed ? <Badge tone="ok">{t("skills:installedBadge")}</Badge> : null}
			actions={
				installed ? null : (
					<Button size="sm" busy={installing.value} onClick={() => void install()}>
						{t("skills:install")}
					</Button>
				)
			}
		/>
	);
}

export function RepositoriesTab(): VNode {
	const list = useFocusAfterRemoval(repos.value.length);
	return (
		<>
			<InstallForm />
			<div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
				{installProgresses.value.map(({ id, source }) => (
					<Notice key={id} title={t("skills:installingSource", { source })}>
						{t("skills:mayTakeWhile")}
					</Notice>
				))}
			</div>
			<Section title={t("skills:featuredTitle")}>
				<List label={t("skills:featuredTitle")}>
					{FEATURED.map((featured) => (
						<FeaturedRow key={featured.repo} featured={featured} />
					))}
				</List>
			</Section>
			<Section title={t("skills:reposTitle")}>
				<div ref={list} tabIndex={-1} className="outline-none">
					{repos.value.length ? (
						<List label={t("skills:reposTitle")}>
							{repos.value.map((repo) => (
								<RepoRow key={repo.source} repo={repo} />
							))}
						</List>
					) : (
						<EmptyState icon="folder" title={t("skills:noRepos")} />
					)}
				</div>
			</Section>
		</>
	);
}
