// ── Repositories of skills to install, by address or among the suggested ones ──

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { RowFailure } from "../../components/ui/Failures";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { type JobEnd, useJob } from "../../outcomes";
import { showToast } from "../../ui";
import { Picture } from "./Picture";
import { repoHref, repoOwner, repoPicture } from "./repo-links";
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

/** What is typed in the install field. It stays when another tab is shown. */
const wanted = signal("");

function InstallForm(): VNode {
	const job = useJob<"install">("skills:install");
	const errors = useFormErrors();
	const { error: missing, ...field } = errors.field("source");

	async function install(): Promise<void> {
		const source = wanted.value.trim();
		if (!errors.accept({ source: source ? null : t("onboarding:skills.repositoryRequired") })) return;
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
			className="flex items-start gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				void install();
			}}
		>
			<TextField
				{...field}
				className="min-w-0 flex-1"
				label={t("skills:installLabel")}
				hint={t("skills:installHint")}
				placeholder="anthropics/skills"
				mono
				autoCapitalize="off"
				spellcheck={false}
				error={missing ?? job.failures[0]}
				value={wanted.value}
				onInput={(value) => {
					wanted.value = value;
					job.forget();
				}}
			/>
			<Button type="submit" variant="primary" className="mt-6" busy={!!job.working}>
				{t("skills:install")}
			</Button>
		</form>
	);
}

function FeaturedRow({ featured }: { featured: FeaturedRepo }): VNode {
	const { repo, about, hasRecipe } = featured;
	const job = useJob<"install">(`skills:featured:${repo}`);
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
			error={job.failures.length ? <RowFailure>{job.failures}</RowFailure> : null}
			nameActions
			actions={
				installed ? null : (
					<Button size="sm" busy={!!job.working} onClick={() => void job.run("install", install)}>
						{t("skills:install")}
					</Button>
				)
			}
		/>
	);
}

export function AddRepositories(): VNode {
	return (
		<>
			<InstallForm />
			<div aria-live="polite" className="flex flex-col gap-2 empty:absolute">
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
		</>
	);
}
