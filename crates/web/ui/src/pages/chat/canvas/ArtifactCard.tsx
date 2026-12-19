// ── Artifact cards shown in the transcript ──────────────────
//
// A card marks the point where the agent made or changed an artifact and
// opens it in the pane. Design cards sit after the turn (or the design tool
// call) that produced the version; snippet cards sit under their code block.

import type { ComponentChildren } from "preact";
import { useTranslation } from "../../../i18n";
import type { ToolItem, TranscriptItem } from "../transcript/model";
import { activeDesign, frameSubject, openDesign, openFrame, paneOpen, paneView, shownVersion } from "./store";
import type { DesignArtifacts } from "./types";
import { versionReason } from "./version-reason";

/** Tools whose successful call marks a design as made or reopened. */
const DESIGN_TOOLS = new Set(["design_create", "design_open"]);

export interface DesignCardRef {
	designId: string;
	runId?: string;
	/** Title from the tool result, until the design list has loaded. */
	title?: string;
	/** Version from the tool result, until the design list has loaded. */
	version?: number;
}

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function designRefOf(item: ToolItem): DesignCardRef | null {
	if (!(DESIGN_TOOLS.has(item.name) && item.status === "ok")) return null;
	const result = record(item.result);
	const designId =
		(typeof result?.design_id === "string" && result.design_id) ||
		(typeof item.args.design_id === "string" && item.args.design_id) ||
		"";
	if (!designId) return null;
	return {
		designId,
		runId: item.runId,
		title: typeof result?.title === "string" ? result.title : undefined,
		version: typeof result?.version === "number" ? result.version : undefined,
	};
}

/**
 * Where design cards go, keyed by the transcript item they follow. One card
 * per design and run: after its design tool call when there is one, else
 * after the run's last item (versions are recorded when the turn ends).
 */
export function designCardAnchors(
	items: TranscriptItem[],
	entries: DesignArtifacts[],
	sessionKey: string,
): Map<string, DesignCardRef[]> {
	const anchors = new Map<string, DesignCardRef[]>();
	const seen = new Set<string>();
	const lastOfRun = new Map<string, string>();
	const add = (anchor: string, ref: DesignCardRef) => {
		const key = `${ref.designId}\u0000${ref.runId ?? anchor}`;
		if (seen.has(key)) return;
		seen.add(key);
		anchors.set(anchor, [...(anchors.get(anchor) ?? []), ref]);
	};
	for (const item of items) {
		if ((item.kind === "assistant" || item.kind === "tool") && item.runId) lastOfRun.set(item.runId, item.id);
	}
	for (const item of items) {
		if (item.kind !== "tool") continue;
		const ref = designRefOf(item);
		if (ref) add(item.id, ref);
	}
	for (const entry of entries) {
		for (const version of [...entry.versions].reverse()) {
			if (!version.runId || (version.sessionKey && version.sessionKey !== sessionKey)) continue;
			const anchor = lastOfRun.get(version.runId);
			if (anchor) add(anchor, { designId: entry.design.id, runId: version.runId });
		}
	}
	return anchors;
}

interface CardShellProps {
	icon: string;
	title: string;
	meta: string;
	active: boolean;
	onOpen: () => void;
	testId: string;
	children?: ComponentChildren;
}

function CardShell({ icon, title, meta, active, onOpen, testId, children }: CardShellProps) {
	const { t } = useTranslation("canvas");
	return (
		<div className={`artifact-card${active ? " is-active" : ""}`} data-testid={testId}>
			<button type="button" className="artifact-card__main" onClick={onOpen} aria-pressed={active}>
				<span className="artifact-card__icon" aria-hidden="true">
					<span className={`an-i ${icon}`} />
				</span>
				<span className="artifact-card__text">
					<span className="artifact-card__title">{title}</span>
					<span className="artifact-card__meta">{meta}</span>
				</span>
				<span className="artifact-card__action">{t(active ? "shownInPane" : "openInPane")}</span>
			</button>
			{children}
		</div>
	);
}

interface DesignCardProps {
	cardRef: DesignCardRef;
	entries: DesignArtifacts[];
}

/** The version a card stands for: the newest one its run recorded. */
function cardVersion(cardRef: DesignCardRef, entry: DesignArtifacts | undefined): number | null {
	const fromRun = entry?.versions.find((version) => cardRef.runId && version.runId === cardRef.runId)?.version;
	return fromRun ?? cardRef.version ?? entry?.design.currentVersion ?? null;
}

export function DesignCard({ cardRef, entries }: DesignCardProps) {
	const { t } = useTranslation("canvas");
	const entry = entries.find((candidate) => candidate.design.id === cardRef.designId);
	const version = cardVersion(cardRef, entry);
	const current = entry?.design.currentVersion ?? version;
	const isLatest = version === null || version === current;
	const title = entry?.design.title ?? cardRef.title ?? t("untitledDesign");
	const recorded = entry?.versions.find((candidate) => candidate.version === version);
	const meta = [
		t("designKind"),
		version ? t(isLatest ? "versionLatest" : "versionShort", { version }) : "",
		recorded && recorded.reason !== "created" ? versionReason(recorded) : "",
	]
		.filter(Boolean)
		.join(" · ");
	const shown =
		paneOpen.value &&
		paneView.value === "preview" &&
		!frameSubject.value &&
		activeDesign.value?.id === cardRef.designId &&
		(isLatest ? shownVersion.value === null : shownVersion.value === version);
	return (
		<CardShell
			icon="an-i-palette"
			title={title}
			meta={meta}
			active={shown}
			testId="artifact-card"
			onOpen={() => void openDesign(cardRef.designId, isLatest ? null : version)}
		/>
	);
}

interface SnippetCardProps {
	snippetKey: string;
	sessionKey: string;
	title: string;
	lang: string;
	code: string;
	children?: ComponentChildren;
}

export function SnippetCard({ snippetKey, sessionKey, title, lang, code, children }: SnippetCardProps) {
	const { t } = useTranslation("canvas");
	const shown = paneOpen.value && paneView.value === "preview" && frameSubject.value?.key === snippetKey;
	return (
		<CardShell
			icon={lang === "svg" ? "an-i-image" : "an-i-file"}
			title={title}
			meta={t(lang === "svg" ? "svgKind" : "htmlKind")}
			active={shown}
			testId="snippet-card"
			onOpen={() => openFrame({ kind: "snippet", key: snippetKey, sessionKey, title, lang, code })}
		>
			{children}
		</CardShell>
	);
}
