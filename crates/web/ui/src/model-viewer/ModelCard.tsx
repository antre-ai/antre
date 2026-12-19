// ── 3D model cards in the chat ──────────────────────────────
//
// A card follows the step where the agent wrote, read or named a model
// file. The viewer mounts on demand: each one holds a WebGL context and
// browsers only allow a handful per page.

import { useState } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { useTranslation } from "../i18n";
import { ChatCard } from "../pages/chat/canvas/ChatCard";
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
		<ChatCard
			icon="box"
			title={name}
			meta={`${t("model.card")} · ${path}`}
			trailing={shown ? undefined : t("model.show")}
			expanded={shown}
			testId="model-card"
			onSelect={() => setShown(!shown)}
		>
			{shown ? (
				<div className="model-file">
					<ModelViewer sessionKey={sessionKey} path={path} compact />
					<Button variant="ghost" size="sm" icon="folder" className="self-start" onClick={openInFiles}>
						{t("model.openInFiles")}
					</Button>
				</div>
			) : null}
		</ChatCard>
	);
}
