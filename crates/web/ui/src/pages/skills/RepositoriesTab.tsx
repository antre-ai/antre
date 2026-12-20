// ── Repositories of skills: install, suggested, installed ────

import type { VNode } from "preact";
import { List } from "../../components/ui/List";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { t } from "../../i18n";
import { AddRepositories } from "./AddRepositories";
import { RepoRow } from "./RepoRow";
import { loadFailure, loading, repos } from "./store";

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
	return loadFailure.value ? null : <EmptyState icon="folder" title={t("skills:noRepos")} />;
}

export function RepositoriesTab(): VNode {
	return (
		<>
			<AddRepositories />
			<Section title={t("skills:reposTitle")}>
				<InstalledRepos />
			</Section>
		</>
	);
}
