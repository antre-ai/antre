// ── List of the session's (or project's) artifacts ──────────

import type { ComponentChildren } from "preact";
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

interface RowProps {
	icon: string;
	title: string;
	meta: string;
	active: boolean;
	onOpen: () => void;
	actions?: ComponentChildren;
}

function Row({ icon, title, meta, active, onOpen, actions }: RowProps) {
	return (
		<div className={`artifact-row${active ? " is-active" : ""}`}>
			<button type="button" className="artifact-row__main" aria-pressed={active} onClick={onOpen}>
				<span className={`an-i ${icon} an-i--sm`} aria-hidden="true" />
				<span className="artifact-row__text">
					<span className="artifact-row__title">{title}</span>
					<span className="artifact-row__meta">{meta}</span>
				</span>
			</button>
			{actions}
		</div>
	);
}

function DesignEntry({ entry, otherSession }: { entry: DesignArtifacts; otherSession: boolean }) {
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
		<li className="artifact-entry" data-testid="artifact-design">
			<Row
				icon="an-i-palette"
				title={design.title}
				meta={meta}
				active={showing && shownVersion.value === null}
				onOpen={() => void openDesign(design.id)}
			/>
			{versions.length > 1 || exports.length > 0 ? (
				<details className="artifact-entry__details">
					<summary>
						{[
							t("versionCount", { count: versions.length }),
							exports.length ? t("exportCount", { count: exports.length }) : "",
						]
							.filter(Boolean)
							.join(" · ")}
					</summary>
					<ul className="artifact-sublist" aria-label={t("versionsOf", { title: design.title })}>
						{versions.slice(0, VERSIONS_SHOWN).map((version) => (
							<li key={version.version}>
								<button
									type="button"
									className="artifact-subrow"
									aria-pressed={showing && shownVersion.value === version.version}
									onClick={() =>
										void openDesign(design.id, version.version === design.currentVersion ? null : version.version)
									}
								>
									<span className="an-mono">v{version.version}</span>
									<span className="artifact-subrow__text">{versionReason(version)}</span>
									<span className="artifact-subrow__meta">{when(version.createdAt)}</span>
								</button>
							</li>
						))}
					</ul>
					{exports.length > 0 ? (
						<ul className="artifact-sublist" aria-label={t("exportsOf", { title: design.title })}>
							{exports.map((record) => (
								<li key={record.id}>
									<a
										className="artifact-subrow"
										href={exportUrl(design.id, record.format, record.version)}
										download=""
										rel="noopener"
									>
										<span className="an-i an-i-download an-i--sm" aria-hidden="true" />
										<span className="artifact-subrow__text">
											{t("exportRow", { format: t(`export_${record.format}`), version: record.version })}
										</span>
										<span className="artifact-subrow__meta">{when(record.createdAt)}</span>
									</a>
								</li>
							))}
						</ul>
					) : null}
				</details>
			) : null}
		</li>
	);
}

function TranscriptEntry({ artifact }: { artifact: TranscriptArtifact }) {
	const { t } = useTranslation("canvas");
	const subject = artifact.subject;
	const kind = subject.kind === "app" ? "appKind" : subject.lang === "svg" ? "svgKind" : "htmlKind";
	const icon = subject.kind === "app" ? "an-i-puzzle" : subject.lang === "svg" ? "an-i-image" : "an-i-file";
	return (
		<li className="artifact-entry" data-testid={subject.kind === "app" ? "artifact-app" : "artifact-snippet"}>
			<Row
				icon={icon}
				title={subject.title}
				meta={t(kind)}
				active={frameSubject.value?.key === subject.key}
				onOpen={() => openFrame(subject)}
				actions={
					<button
						type="button"
						className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
						aria-label={t("showInChat", { title: subject.title })}
						title={t("showInChat", { title: subject.title })}
						onClick={() => scrollToMessage(artifact.itemId)}
					>
						<span className="an-i an-i-chat an-i--sm" aria-hidden="true" />
					</button>
				}
			/>
		</li>
	);
}

function Section({ title, count, children }: { title: string; count: number; children: ComponentChildren }) {
	if (count === 0) return null;
	return (
		<section className="artifact-section">
			<h3 className="an-side__group artifact-section__title">
				{title}
				<span className="an-badge an-badge--outline">{count}</span>
			</h3>
			<ul className="artifact-list" aria-label={title}>
				{children}
			</ul>
		</section>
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
		<div className="an-pane__body artifact-pane" data-testid="canvas-artifacts">
			<fieldset className="an-segment m-0 min-w-0 self-start">
				<legend className="sr-only">{t("artifactScope")}</legend>
				<button
					type="button"
					className={scope === "session" ? "is-active" : ""}
					aria-pressed={scope === "session"}
					onClick={() => setArtifactScope("session")}
				>
					{t("scopeSession")}
				</button>
				<button
					type="button"
					className={scope === "project" ? "is-active" : ""}
					aria-pressed={scope === "project"}
					disabled={!projectId}
					title={projectId ? undefined : t("noProject")}
					onClick={() => setArtifactScope("project")}
				>
					{t("scopeProject")}
				</button>
			</fieldset>
			{artifactsError.value ? (
				<div className="an-banner an-banner--warn" role="alert">
					<span className="an-i an-i-warn an-i--sm" aria-hidden="true" />
					<span className="flex-1">{artifactsError.value}</span>
				</div>
			) : null}
			{empty ? <div className="an-empty">{t(scope === "project" ? "emptyProject" : "emptySession")}</div> : null}
			<Section title={t("sectionDesigns")} count={designsShown.length}>
				{designsShown.map((entry) => (
					<DesignEntry
						key={entry.design.id}
						entry={entry}
						otherSession={scope === "project" && entry.design.sessionKey !== sessionKey}
					/>
				))}
			</Section>
			<Section title={t("sectionSnippets")} count={snippets.length}>
				{snippets.map((artifact) => (
					<TranscriptEntry key={artifact.key} artifact={artifact} />
				))}
			</Section>
			<Section title={t("sectionApps")} count={apps.length}>
				{apps.map((artifact) => (
					<TranscriptEntry key={artifact.key} artifact={artifact} />
				))}
			</Section>
			{scope === "project" ? <div className="an-hint">{t("projectScopeNote")}</div> : null}
		</div>
	);
}
