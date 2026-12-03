// ── 3D model cards in the chat ──────────────────────────────
//
// A card follows the step where the agent wrote, read or named a model
// file. The viewer mounts on demand: each one holds a WebGL context and
// browsers only allow a handful per page.

import { useState } from "preact/hooks";
import { useTranslation } from "../i18n";
import { revealRequest } from "../pages/chat/panes/files/api";
import { openPane } from "../pages/chat/panes/store";
import type { TranscriptItem } from "../pages/chat/transcript/model";
import { findModelPaths } from "./formats";
import { ModelViewer } from "./ModelViewer";

const FILES_PANE = "core/pane.files";

function strings(value: unknown, depth = 0): string[] {
	if (typeof value === "string") return [value];
	if (depth > 3 || !value || typeof value !== "object") return [];
	return Object.entries(value).flatMap(([key, child]) => (key.startsWith("_") ? [] : strings(child, depth + 1)));
}

function pathsOf(item: TranscriptItem): string[] {
	if (item.kind === "assistant") return item.final ? findModelPaths(item.text) : [];
	if (item.kind !== "tool" || item.status !== "ok") return [];
	return findModelPaths([...strings(item.args), ...strings(item.result)].join("\n"));
}

/** Model files to show after each transcript item, keyed by item id; each path once, where it first appears. */
export function modelCardAnchors(items: TranscriptItem[]): Map<string, string[]> {
	const anchors = new Map<string, string[]>();
	const seen = new Set<string>();
	for (const item of items) {
		const fresh = pathsOf(item).filter((path) => !seen.has(path));
		if (fresh.length === 0) continue;
		for (const path of fresh) seen.add(path);
		anchors.set(item.id, fresh);
	}
	return anchors;
}

interface ModelCardProps {
	sessionKey: string;
	path: string;
}

export function ModelCard({ sessionKey, path }: ModelCardProps) {
	const { t } = useTranslation("panes");
	const [shown, setShown] = useState(false);
	const name = path.split("/").pop() ?? path;
	const openInFiles = () => {
		revealRequest.value = { sessionKey, path, nonce: Date.now() };
		openPane(FILES_PANE);
	};
	return (
		<div className="artifact-card model-card" data-testid="model-card">
			<button type="button" className="artifact-card__main" onClick={() => setShown(!shown)} aria-expanded={shown}>
				<span className="artifact-card__icon" aria-hidden="true">
					<span className="an-i an-i-box" />
				</span>
				<span className="artifact-card__text">
					<span className="artifact-card__title">{name}</span>
					<span className="artifact-card__meta" title={path}>
						{t("model.card")} · {path}
					</span>
				</span>
				<span className="artifact-card__action">{t("model.show")}</span>
			</button>
			{shown ? (
				<div className="model-card__body">
					<ModelViewer sessionKey={sessionKey} path={path} compact />
					<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={openInFiles}>
						<span className="an-i an-i-folder an-i--sm" aria-hidden="true" />
						{t("model.openInFiles")}
					</button>
				</div>
			) : null}
		</div>
	);
}
