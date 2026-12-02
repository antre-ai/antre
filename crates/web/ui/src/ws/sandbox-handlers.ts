// ── Sandbox event handlers ───────────────────────────────────

import { chatAddMsg } from "../chat-ui";
import { t } from "../i18n";
import { appendNode, removeNode } from "../pages/chat/transcript/actions";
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
		sandboxPrepareIndicatorEl = chatAddMsg("system", t("chat:sandbox.preparing"));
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

let buildIndicatorEl: HTMLElement | null = null;
let buildTimerInterval: ReturnType<typeof setInterval> | null = null;
let buildStartTime = 0;

function clearBuildIndicator(): void {
	if (buildTimerInterval) {
		clearInterval(buildTimerInterval);
		buildTimerInterval = null;
	}
	if (buildIndicatorEl) {
		removeNode(buildIndicatorEl);
		buildIndicatorEl = null;
	}
}

function formatElapsed(ms: number): string {
	const secs = Math.floor(ms / 1000);
	const m = Math.floor(secs / 60);
	const s = secs % 60;
	return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function handleSandboxImageBuild(payload: SandboxPhasePayload): void {
	const phase = payload.phase;
	// Update the sandboxInfo signal so all pages (chat, settings) reflect the build state.
	updateSandboxBuildingFlag(phase === "start");

	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	if (phase === "start") {
		clearBuildIndicator();
		buildStartTime = Date.now();

		buildIndicatorEl = document.createElement("div");
		buildIndicatorEl.className = "msg system download-indicator";

		const status = document.createElement("div");
		status.className = "download-status";
		const pkgCount = payload.package_count || 0;
		status.textContent =
			pkgCount > 0 ? t("chat:sandbox.buildingWithPackages", { count: pkgCount }) : t("chat:sandbox.building");
		buildIndicatorEl.appendChild(status);

		const progressContainer = document.createElement("div");
		progressContainer.className = "download-progress indeterminate";
		const progressBar = document.createElement("div");
		progressBar.className = "download-progress-bar";
		progressContainer.appendChild(progressBar);
		buildIndicatorEl.appendChild(progressContainer);

		const progressText = document.createElement("div");
		progressText.className = "download-progress-text";
		progressText.textContent = t("chat:sandbox.firstRun");
		buildIndicatorEl.appendChild(progressText);

		if (S.chatMsgBox) {
			clearChatEmptyState();
			appendNode(buildIndicatorEl);
		}

		// Update elapsed time every second.
		buildTimerInterval = setInterval(() => {
			const textEl = buildIndicatorEl?.querySelector(".download-progress-text");
			if (textEl) {
				textEl.textContent = t("chat:sandbox.elapsed", { time: formatElapsed(Date.now() - buildStartTime) });
			}
		}, 1000);
	} else if (phase === "done") {
		clearBuildIndicator();
		if (!payload.built) {
			// Image was already cached — no need to tell the user about it.
			return;
		}
		chatAddMsg("system", t("chat:sandbox.imageReady"));
	} else if (phase === "error") {
		clearBuildIndicator();
		chatAddMsg("error", t("chat:sandbox.buildFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

export function handleSandboxImageProvision(payload: SandboxPhasePayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;
	if (payload.phase === "start") {
		statusNotices.set("provision", chatAddMsg("system", t("chat:sandbox.provisioning")));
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
		statusNotices.set("host", chatAddMsg("system", msg));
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
	const image = payload.image || "browser container";
	if (payload.phase === "start") {
		statusNotices.set("browser", chatAddMsg("system", t("chat:sandbox.pullingBrowser", { image })));
	} else if (payload.phase === "done") {
		removeNode(statusNotices.get("browser"));
		chatAddMsg("system", t("chat:sandbox.browserReady", { image }));
	} else if (payload.phase === "error") {
		removeNode(statusNotices.get("browser"));
		chatAddMsg("error", t("chat:sandbox.browserFailed", { error: payload.error || t("common:errors.unknown") }));
	}
}

// Track download indicator element
let downloadIndicatorEl: HTMLElement | null = null;

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Download progress UI with multiple states
export function handleLocalLlmDownload(payload: LocalLlmDownloadPayload): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	const modelName = payload.displayName || payload.modelId || "model";

	if (payload.error) {
		// Download error
		if (downloadIndicatorEl) {
			removeNode(downloadIndicatorEl);
			downloadIndicatorEl = null;
		}
		chatAddMsg("error", t("chat:sandbox.downloadFailed", { model: modelName, error: payload.error }));
		return;
	}

	if (payload.complete) {
		// Download complete
		if (downloadIndicatorEl) {
			removeNode(downloadIndicatorEl);
			downloadIndicatorEl = null;
		}
		chatAddMsg("system", t("chat:sandbox.modelReady", { model: modelName }));
		return;
	}

	// Download in progress - show/update progress indicator
	if (!downloadIndicatorEl) {
		downloadIndicatorEl = document.createElement("div");
		downloadIndicatorEl.className = "msg system download-indicator";

		const status = document.createElement("div");
		status.className = "download-status";
		status.textContent = t("chat:sandbox.downloading", { model: modelName });
		downloadIndicatorEl.appendChild(status);

		const progressContainer = document.createElement("div");
		progressContainer.className = "download-progress";
		const progressBar = document.createElement("div");
		progressBar.className = "download-progress-bar";
		progressContainer.appendChild(progressBar);
		downloadIndicatorEl.appendChild(progressContainer);

		const progressText = document.createElement("div");
		progressText.className = "download-progress-text";
		downloadIndicatorEl.appendChild(progressText);

		if (S.chatMsgBox) {
			clearChatEmptyState();
			appendNode(downloadIndicatorEl);
		}
	}

	// Update progress bar
	const barEl = downloadIndicatorEl.querySelector(".download-progress-bar") as HTMLElement | null;
	const textEl = downloadIndicatorEl.querySelector(".download-progress-text") as HTMLElement | null;
	const containerEl = downloadIndicatorEl.querySelector(".download-progress") as HTMLElement | null;

	if (barEl && containerEl) {
		if (payload.progress != null) {
			// Determinate progress - show actual percentage
			containerEl.classList.remove("indeterminate");
			barEl.style.width = `${payload.progress.toFixed(1)}%`;
		} else if (payload.total == null && payload.downloaded != null) {
			// Indeterminate progress - CSS handles the animation
			containerEl.classList.add("indeterminate");
			barEl.style.width = ""; // Let CSS control width
		}
	}

	if (payload.downloaded != null && textEl) {
		const downloadedMb = (payload.downloaded / (1024 * 1024)).toFixed(1);
		if (payload.total == null) {
			textEl.textContent = `${downloadedMb} MB`;
		} else {
			const totalMb = (payload.total / (1024 * 1024)).toFixed(1);
			textEl.textContent = `${downloadedMb} / ${totalMb} MB`;
		}
	}
}

// ── Local LLM lifecycle handler ──────────────────────────────

let lifecycleIndicatorEl: HTMLElement | null = null;

export function handleLocalLlmLifecycle(raw: Record<string, unknown>): void {
	const isChatPage = currentPrefix === "/chats";
	if (!isChatPage) return;

	const payload = raw as unknown as LocalLlmLifecyclePayload;
	const modelName = payload.modelId || "model";

	if (payload.state === "loading") {
		if (lifecycleIndicatorEl) {
			removeNode(lifecycleIndicatorEl);
		}
		lifecycleIndicatorEl = chatAddMsg("system", t("chat:sandbox.loadingModel", { model: modelName }));
	} else if (payload.state === "loaded") {
		if (lifecycleIndicatorEl) {
			removeNode(lifecycleIndicatorEl);
			lifecycleIndicatorEl = null;
		}
		const sizeStr = payload.modelSizeBytes ? ` (${(payload.modelSizeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB)` : "";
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
