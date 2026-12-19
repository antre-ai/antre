// ── Sandbox event handlers ───────────────────────────────────

import { chatAddMsg } from "../chat-ui";
import { formatBytes, formatDuration } from "../format";
import { t } from "../i18n";
import { addThreadStatus, type ThreadStatus } from "../pages/chat/ThreadStatus";
import { removeNode } from "../pages/chat/transcript/actions";
import { currentPrefix } from "../router";
import * as S from "../state";
import type { LocalLlmDownloadPayload, LocalLlmLifecyclePayload, SandboxPhasePayload } from "../types/ws-events";
import { clearChatEmptyState } from "./shared";

/** Subset of SandboxInfo relevant to the building flag. */
interface SandboxInfoState {
	image_building?: boolean;
	[key: string]: unknown;
}

function updateSandboxBuildingFlag(building: boolean): void {
	const info = S.sandboxInfo as SandboxInfoState | null;
	if (info) S.setSandboxInfo({ ...info, image_building: building });
}

/** "In progress" notices, removed when their phase ends. */
const statusNotices = new Map<string, HTMLElement | null>();

let sandboxPrepareIndicatorEl: HTMLElement | null = null;
export function handleSandboxPrepare(payload: SandboxPhasePayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	if (payload.phase === "start") {
		if (sandboxPrepareIndicatorEl) {
			removeNode(sandboxPrepareIndicatorEl);
			sandboxPrepareIndicatorEl = null;
		}
		sandboxPrepareIndicatorEl = chatAddMsg("busy", t("chat:sandbox.preparing"));
		return;
	}

	if (sandboxPrepareIndicatorEl) {
		removeNode(sandboxPrepareIndicatorEl);
		sandboxPrepareIndicatorEl = null;
	}

	if (payload.phase === "error") {
		chatAddMsg("error", t("chat:sandbox.setupFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

let build: ThreadStatus | null = null;
let buildTimer: ReturnType<typeof setInterval> | undefined;

function clearBuildStatus(): void {
	clearInterval(buildTimer);
	build?.remove();
	build = null;
}

export function handleSandboxImageBuild(payload: SandboxPhasePayload): void {
	const phase = payload.phase;
	// Update the sandboxInfo signal so all pages (chat, settings) reflect the build state.
	updateSandboxBuildingFlag(phase === "start");

	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	if (phase === "start") {
		clearBuildStatus();
		clearChatEmptyState();
		const startedAt = Date.now();
		const packages = payload.package_count || 0;
		build = addThreadStatus(
			packages > 0 ? t("chat:sandbox.buildingWithPackages", { count: packages }) : t("chat:sandbox.building"),
			{ detail: t("chat:sandbox.firstRun") },
		);
		buildTimer = setInterval(() => {
			const elapsed = Math.floor((Date.now() - startedAt) / 1000) * 1000;
			build?.update({ detail: t("chat:sandbox.elapsed", { time: formatDuration(elapsed) }) });
		}, 1000);
	} else if (phase === "done") {
		clearBuildStatus();
		if (!payload.built) {
			// Image was already cached — no need to tell the user about it.
			return;
		}
		chatAddMsg("system", t("chat:sandbox.imageReady"));
	} else if (phase === "error") {
		clearBuildStatus();
		chatAddMsg("error", t("chat:sandbox.buildFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

export function handleSandboxImageProvision(payload: SandboxPhasePayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;
	if (payload.phase === "start") {
		statusNotices.set("provision", chatAddMsg("busy", t("chat:sandbox.provisioning")));
	} else if (payload.phase === "done") {
		removeNode(statusNotices.get("provision"));
		chatAddMsg("system", t("chat:sandbox.provisioned"));
	} else if (payload.phase === "error") {
		removeNode(statusNotices.get("provision"));
		chatAddMsg("error", t("chat:sandbox.provisionFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Provisioning UI with multiple phases
export function handleSandboxHostProvision(payload: SandboxPhasePayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;
	if (payload.phase === "start") {
		const msg = t("chat:sandbox.installingHost", { count: payload.count || 0 });
		statusNotices.set("host", chatAddMsg("busy", msg));
	} else if (payload.phase === "done") {
		removeNode(statusNotices.get("host"));
		const parts: string[] = [];
		if ((payload.installed || 0) > 0) parts.push(t("chat:sandbox.installed", { count: payload.installed }));
		if ((payload.skipped || 0) > 0) parts.push(t("chat:sandbox.present", { count: payload.skipped }));
		chatAddMsg("system", t("chat:sandbox.hostReady", { details: parts.join(", ") || t("chat:slash.done") }));
	} else if (payload.phase === "error") {
		removeNode(statusNotices.get("host"));
		chatAddMsg("error", t("chat:sandbox.hostFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

export function handleBrowserImagePull(payload: SandboxPhasePayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;
	const image = payload.image || t("chat:sandbox.unnamedBrowser");
	if (payload.phase === "start") {
		statusNotices.set("browser", chatAddMsg("busy", t("chat:sandbox.pullingBrowser", { image })));
	} else if (payload.phase === "done") {
		removeNode(statusNotices.get("browser"));
		chatAddMsg("system", t("chat:sandbox.browserReady", { image }));
	} else if (payload.phase === "error") {
		removeNode(statusNotices.get("browser"));
		chatAddMsg("error", t("chat:sandbox.browserFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

let download: ThreadStatus | null = null;

function clearDownloadStatus(): void {
	download?.remove();
	download = null;
}

export function handleLocalLlmDownload(payload: LocalLlmDownloadPayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	const modelName = payload.displayName || payload.modelId || t("chat:sandbox.unnamedModel");

	if (payload.error) {
		clearDownloadStatus();
		chatAddMsg("error", t("chat:sandbox.downloadFailed", { model: modelName, error: payload.error }));
		return;
	}

	if (payload.complete) {
		clearDownloadStatus();
		chatAddMsg("system", t("chat:sandbox.modelReady", { model: modelName }));
		return;
	}

	const { progress, downloaded, total } = payload;
	const sizes = [downloaded, total].filter((size) => size !== null && size !== undefined).map(formatBytes);
	const state = { value: progress ?? undefined, detail: sizes.join(" / ") || undefined };
	if (download) {
		download.update(state);
		return;
	}
	clearChatEmptyState();
	download = addThreadStatus(t("chat:sandbox.downloading", { model: modelName }), state);
}

// ── Local LLM lifecycle handler ──────────────────────────────

let lifecycleIndicatorEl: HTMLElement | null = null;

/** The server says nothing of a model that fails to load: the run that needed it ends. */
export function hideModelLoading(): void {
	if (lifecycleIndicatorEl) removeNode(lifecycleIndicatorEl);
	lifecycleIndicatorEl = null;
}

export function handleLocalLlmLifecycle(raw: Record<string, unknown>): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	const payload = raw as unknown as LocalLlmLifecyclePayload;
	const modelName = payload.modelId || t("chat:sandbox.unnamedModel");

	if (payload.state === "loading") {
		hideModelLoading();
		lifecycleIndicatorEl = chatAddMsg("busy", t("chat:sandbox.loadingModel", { model: modelName }));
	} else if (payload.state === "loaded") {
		hideModelLoading();
		const sizeStr = payload.modelSizeBytes ? ` (${formatBytes(payload.modelSizeBytes)})` : "";
		chatAddMsg("system", t("chat:sandbox.modelLoaded", { model: modelName, size: sizeStr }));
	} else if (payload.state === "unloaded") {
		const msg =
			payload.reason === "idle"
				? t("chat:sandbox.unloadedIdle", { model: modelName })
				: t("chat:sandbox.unloaded", { model: modelName });
		chatAddMsg("system", msg);
	}
	// "unloading" state is transient — no need to show in chat
}
