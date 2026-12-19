// ── Repositories of skills: install, suggested, installed ────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useFocusAfterRemoval, useFocusInRow } from "../../components/keep-focus";
import { RowFailure } from "../../components/RowFailure";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { type JobEnd, useJob } from "../../outcomes";
import { showToast } from "../../ui";
import { Picture } from "./Picture";
import { RepoRow } from "./RepoRow";
import { repoHref, repoOwner, repoPicture } from "./repo-links";
import { installProgresses, installRepo, loadFailed, loading, repos } from "./store";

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

/** What is typed in the install field. It stays when another tab is shown. */
const wanted = signal("");

function InstallForm(): VNode {
	const job = useJob<"install">("skills:install");
	const form = useFocusInRow<HTMLFormElement>();

	async function install(): Promise<void> {
		const source = wanted.value.trim();
		if (!source) return;
		await job.run("install", async () => {
			const failure = await installRepo(source);
			// Another address can have been typed since: it stays, and is not the one that failed.
			const isSame = wanted.value.trim() === source;
			if (!failure) {
				if (isSame) wanted.value = "";
				return {};
			}
			if (isSame) return { failures: [failure] };
			showToast(failure, "error");
			return {};
		});
	}

	return (
		<form
			ref={form}
			className="flex items-start gap-2"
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
				error={job.failures[0]}
				value={wanted.value}
				onInput={(value) => {
					wanted.value = value;
					job.forget();
				}}
			/>
			<Button type="submit" variant="primary" className="mt-6" busy={!!job.working} disabled={!wanted.value.trim()}>
				{t("skills:install")}
			</Button>
		</form>
	);
}

function FeaturedRow({ featured }: { featured: FeaturedRepo }): VNode {
	const { repo, about, hasRecipe } = featured;
	const job = useJob<"install">(`skills:featured:${repo}`);
	const action = useFocusInRow();
	const installed = repos.value.some((other) => other.source === repo);

	async function install(): Promise<JobEnd> {
		const failure = await installRepo(repo);
		if (failure) return { failures: [failure] };
		if (hasRecipe) void announceRecipe(repo);
		return {};
	}

	return (
		<ListRow
			leading={<Picture src={repoPicture(repo)} name={repoOwner(repo)} />}
			title={
				<ExternalLink href={repoHref(repo)} className="font-code">
					{repo}
				</ExternalLink>
			}
			meta={t(about)}
			badges={installed ? <Badge tone="ok">{t("skills:installedBadge")}</Badge> : null}
			error={job.failures.length ? <RowFailure lines={job.failures} /> : null}
			actions={
				installed ? null : (
					<div ref={action}>
						<Button size="sm" busy={!!job.working} onClick={() => void job.run("install", install)}>
							{t("skills:install")}
						</Button>
					</div>
				)
			}
		/>
	);
}

function InstalledRepos(): VNode | null {
	if (repos.value.length) {
		return (
			<List label={t("skills:reposTitle")}>
				{repos.value.map((repo) => (
					<RepoRow key={repo.source} repo={repo} />
				))}
			</List>
		);
	}
	if (loading.value) return <Loading />;
	return loadFailed.value ? null : <EmptyState icon="folder" title={t("skills:noRepos")} />;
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
					<InstalledRepos />
				</div>
			</Section>
		</>
	);
}
