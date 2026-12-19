// ── List of the session's (or project's) artifacts ──────────

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { IconButton } from "../../../components/ui/IconButton";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { Segmented } from "../../../components/ui/Segmented";
import { EmptyState, Loading } from "../../../components/ui/States";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import { activeSessionKey } from "../../../stores/session-store";
import {
	activeProjectId,
	artifactScope,
	artifactsError,
	artifactsLoading,
	loadArtifacts,
	projectArtifacts,
	sessionArtifacts,
	setArtifactScope,
	type TranscriptArtifact,
	transcriptArtifacts,
} from "./artifacts";
import { downloadExport } from "./download";
import { focusIsLost } from "./focus";
import { showInChat } from "./show-in-chat";
import { activeDesign, frameSubject, openDesign, openFrame, shownVersion } from "./store";
import type { DesignArtifacts } from "./types";
import { versionReason } from "./version-reason";

/** Versions listed under a design until one asks for all. */
const VERSIONS_SHOWN = 5;

function when(seconds: number): string {
	return formatDateTime(seconds * 1000);
}

/** The last versions of a design, and the files exported from it. */
function DesignHistory({ entry, showing }: { entry: DesignArtifacts; showing: boolean }) {
	const { t } = useTranslation("canvas");
	const { design, versions, exports } = entry;
	const [all, setAll] = useState(false);
	const label = [
		t("versionCount", { count: versions.length }),
		exports.length ? t("exportCount", { count: exports.length }) : "",
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<Disclosure label={label}>
			<List label={t("versionsOf", { title: design.title })}>
				{versions.slice(0, all ? undefined : VERSIONS_SHOWN).map((version) => (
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
			{versions.length > VERSIONS_SHOWN ? (
				<Button variant="ghost" size="sm" className="self-start" aria-expanded={all} onClick={() => setAll(!all)}>
					{all ? t("showFewerVersions") : t("showAllVersions", { count: versions.length })}
				</Button>
			) : null}
			{exports.length > 0 ? (
				<List label={t("exportsOf", { title: design.title })}>
					{exports.map((record) => (
						<ListRow
							key={record.id}
							title={
								<span className="inline-flex items-center gap-2">
									<Icon name="download" size="sm" />
									{t("exportRow", { format: t(`export_${record.format}`), version: record.version })}
								</span>
							}
							trailing={when(record.createdAt)}
							onSelect={() => downloadExport(design.id, record.format, record.version)}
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
					icon="target"
					label={t("showInChat", { title: subject.title })}
					onClick={() => showInChat(artifact)}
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
	const failure = artifactsError.value;
	const nothing = designsShown.length + snippets.length + apps.length === 0;
	const loading = nothing && artifactsLoading.value;
	const empty = nothing && !loading && !failure;
	const scopeRef = useRef<HTMLDivElement>(null);
	const retried = useRef(false);
	// Retry goes away with its notice, and leaves the keyboard nowhere.
	useEffect(() => {
		if (failure || !retried.current) return;
		retried.current = false;
		if (focusIsLost()) scopeRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
	}, [failure]);
	const retry = () => {
		retried.current = true;
		void loadArtifacts();
	};
	return (
		<div className="canvas-pane__body canvas-pane__body--list" data-testid="canvas-artifacts">
			<div ref={scopeRef} className="flex flex-wrap items-center gap-x-3 gap-y-1">
				<Segmented
					label={t("artifactScope")}
					size="sm"
					value={scope}
					onChange={setArtifactScope}
					options={[
						{ value: "session", label: t("scopeSession") },
						{ value: "project", label: t("scopeProject"), disabled: !projectId },
					]}
				/>
				{projectId ? null : <span className="an-type-caption text-ink-muted">{t("noProject")}</span>}
			</div>
			{failure ? (
				<Notice
					tone="error"
					title={t("listFailed")}
					actions={
						<Button size="sm" icon="refresh" busy={artifactsLoading.value} onClick={retry}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{failure}
				</Notice>
			) : null}
			{loading && !failure ? <Loading block /> : null}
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
