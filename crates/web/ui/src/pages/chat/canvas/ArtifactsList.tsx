// ── List of the session's (or project's) artifacts ──────────

import type { ComponentChildren } from "preact";
import { Badge } from "../../../components/ui/Badge";
import { ButtonLink } from "../../../components/ui/Button";
import { Disclosure } from "../../../components/ui/Disclosure";
import type { IconName } from "../../../components/ui/Icon";
import { IconButton } from "../../../components/ui/IconButton";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { Segmented } from "../../../components/ui/Segmented";
import { EmptyState } from "../../../components/ui/States";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import { exportUrl } from "./api";
import {
	activeProjectId,
	artifactScope,
	artifactsError,
	projectArtifacts,
	sessionArtifacts,
	setArtifactScope,
	type TranscriptArtifact,
	transcriptArtifacts,
} from "./artifacts";
import { activeDesign, frameSubject, openDesign, openFrame, shownVersion } from "./store";
import type { DesignArtifacts } from "./types";
import { versionReason } from "./version-reason";

/** Versions listed under a design before "Show all". */
const VERSIONS_SHOWN = 5;

function when(seconds: number): string {
	return formatDateTime(seconds * 1000);
}

function scrollToMessage(itemId: string): void {
	const node = document.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`);
	node?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** The last versions of a design, and the files exported from it. */
function DesignHistory({ entry, showing }: { entry: DesignArtifacts; showing: boolean }) {
	const { t } = useTranslation("canvas");
	const { design, versions, exports } = entry;
	const label = [
		t("versionCount", { count: versions.length }),
		exports.length ? t("exportCount", { count: exports.length }) : "",
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<Disclosure label={label}>
			<List label={t("versionsOf", { title: design.title })}>
				{versions.slice(0, VERSIONS_SHOWN).map((version) => (
					<ListRow
						key={version.version}
						title={t("versionOption", { version: version.version, reason: versionReason(version) })}
						trailing={when(version.createdAt)}
						pressed={showing && shownVersion.value === version.version}
						onSelect={() =>
							void openDesign(design.id, version.version === design.currentVersion ? null : version.version)
						}
					/>
				))}
			</List>
			{exports.length > 0 ? (
				<List label={t("exportsOf", { title: design.title })}>
					{exports.map((record) => (
						<ListRow
							key={record.id}
							title={
								<ButtonLink
									variant="link"
									size="sm"
									longLabel="wrap"
									icon="download"
									href={exportUrl(design.id, record.format, record.version)}
									download=""
									rel="noopener"
								>
									{t("exportRow", { format: t(`export_${record.format}`), version: record.version })}
								</ButtonLink>
							}
							trailing={when(record.createdAt)}
						/>
					))}
				</List>
			) : null}
		</Disclosure>
	);
}

function DesignRow({ entry, otherSession }: { entry: DesignArtifacts; otherSession: boolean }) {
	const { t } = useTranslation("canvas");
	const { design, versions, exports } = entry;
	const showing = !frameSubject.value && activeDesign.value?.id === design.id;
	const meta = [
		t("versionLatest", { version: design.currentVersion }),
		t("updatedAt", { when: when(design.updatedAt) }),
		otherSession ? t("otherChat") : "",
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<ListRow
			data-testid="artifact-design"
			leading="palette"
			title={design.title}
			meta={meta}
			pressed={showing && shownVersion.value === null}
			onSelect={() => void openDesign(design.id)}
		>
			{versions.length > 1 || exports.length > 0 ? <DesignHistory entry={entry} showing={showing} /> : null}
		</ListRow>
	);
}

function TranscriptRow({ artifact }: { artifact: TranscriptArtifact }) {
	const { t } = useTranslation("canvas");
	const subject = artifact.subject;
	const kind = subject.kind === "app" ? "appKind" : subject.lang === "svg" ? "svgKind" : "htmlKind";
	const icon: IconName = subject.kind === "app" ? "puzzle" : subject.lang === "svg" ? "image" : "file";
	return (
		<ListRow
			data-testid={subject.kind === "app" ? "artifact-app" : "artifact-snippet"}
			leading={icon}
			title={subject.title}
			meta={t(kind)}
			pressed={frameSubject.value?.key === subject.key}
			onSelect={() => openFrame(subject)}
			actions={
				<IconButton
					icon="chat"
					label={t("showInChat", { title: subject.title })}
					onClick={() => scrollToMessage(artifact.itemId)}
				/>
			}
		/>
	);
}

function ArtifactSection({ title, count, children }: { title: string; count: number; children: ComponentChildren }) {
	if (count === 0) return null;
	return (
		<Section
			title={
				<>
					{title} <Badge outline>{count}</Badge>
				</>
			}
		>
			<List label={title}>{children}</List>
		</Section>
	);
}

export function ArtifactsList() {
	const { t } = useTranslation("canvas");
	const scope = artifactScope.value;
	const projectId = activeProjectId.value;
	const sessionKey = activeSessionKey.value;
	const designsShown = scope === "project" ? projectArtifacts.value : sessionArtifacts.value;
	const fromTranscript = scope === "session" ? transcriptArtifacts.value : [];
	const snippets = fromTranscript.filter((artifact) => artifact.subject.kind === "snippet").reverse();
	const apps = fromTranscript.filter((artifact) => artifact.subject.kind === "app").reverse();
	const empty = designsShown.length + snippets.length + apps.length === 0;
	return (
		<div className="canvas-pane__body canvas-pane__body--list" data-testid="canvas-artifacts">
			<Segmented
				label={t("artifactScope")}
				size="sm"
				className="self-start"
				value={scope}
				onChange={setArtifactScope}
				options={[
					{ value: "session", label: t("scopeSession") },
					{
						value: "project",
						label: t("scopeProject"),
						disabled: !projectId,
						title: projectId ? undefined : t("noProject"),
					},
				]}
			/>
			{artifactsError.value ? <Notice tone="error">{artifactsError.value}</Notice> : null}
			{empty && scope === "session" ? (
				<EmptyState icon="layers" title={t("emptySession")}>
					{t("emptySessionHint")}
				</EmptyState>
			) : null}
			{empty && scope === "project" ? <EmptyState icon="layers" title={t("emptyProject")} /> : null}
			<ArtifactSection title={t("sectionDesigns")} count={designsShown.length}>
				{designsShown.map((entry) => (
					<DesignRow
						key={entry.design.id}
						entry={entry}
						otherSession={scope === "project" && entry.design.sessionKey !== sessionKey}
					/>
				))}
			</ArtifactSection>
			<ArtifactSection title={t("sectionSnippets")} count={snippets.length}>
				{snippets.map((artifact) => (
					<TranscriptRow key={artifact.key} artifact={artifact} />
				))}
			</ArtifactSection>
			<ArtifactSection title={t("sectionApps")} count={apps.length}>
				{apps.map((artifact) => (
					<TranscriptRow key={artifact.key} artifact={artifact} />
				))}
			</ArtifactSection>
			{scope === "project" ? <p className="an-type-caption text-ink-muted">{t("projectScopeNote")}</p> : null}
		</div>
	);
}
