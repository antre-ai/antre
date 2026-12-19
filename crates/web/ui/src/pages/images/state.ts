// What the Sandboxes page shows and asks of the server, shared by its tabs.

import { signal } from "@preact/signals";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import { sandboxInfo } from "../../signals";
import type { SandboxGonInfo } from "../../types/gon";

export interface CachedImage {
	tag: string;
	size: string;
	created: string;
	kind: string;
}

export interface ContainerInfo {
	name: string;
	state: string;
	backend: string;
	image: string;
	cpus?: number;
	memory_mb?: number;
}

interface DiskUsageInfo {
	containers_total: number;
	containers_active: number;
	containers_size_bytes: number;
	containers_reclaimable_bytes: number;
	images_total: number;
	images_active: number;
	images_size_bytes: number;
}

interface SandboxInfoValue extends SandboxGonInfo {
	shared_home_enabled?: boolean;
	shared_home_dir?: string;
}

interface SharedHomeConfig {
	enabled?: boolean;
	mode?: string;
	path?: string;
	configured_path?: string;
}

interface RemoteBackendsConfig {
	vercel: {
		configured: boolean;
		from_env?: boolean;
		project_id?: string;
		team_id?: string;
		runtime: string;
		timeout_ms: number;
		vcpus: number;
	};
	daytona: {
		configured: boolean;
		from_env?: boolean;
		api_url: string;
		target?: string;
	};
}

/** What the field holds; null until someone types. */
export const defaultImage = signal<string | null>(null);
export const savingDefault = signal(false);
export const images = signal<CachedImage[]>([]);
export const loading = signal(false);
export const buildName = signal("");
export const buildBase = signal("ubuntu:25.10");
export const buildPackages = signal("");
export const building = signal(false);
/** What the build is doing, then how it ended. */
export const buildOutcome = signal<{ tone: "busy" | "ok" | "error"; text: string } | null>(null);
export const buildWarning = signal("");
export const pruning = signal(false);
export const containers = signal<ContainerInfo[]>([]);
export const loadingContainers = signal(false);
export const diskUsage = signal<DiskUsageInfo | null>(null);
export const cleaningAll = signal(false);
export const restarting = signal(false);
export const containerError = signal("");
export const sharedHomeEnabled = signal(false);
export const sharedHomeMode = signal("off");
export const sharedHomePath = signal("");
export const sharedHomeConfiguredPath = signal("");
export const sharedHomeLoading = signal(false);
export const sharedHomeSaving = signal(false);
export const sharedHomeMsg = signal("");
export const sharedHomeErr = signal("");
export const remoteConfig = signal<RemoteBackendsConfig | null>(null);
export const remoteSaving = signal("");
/** The backend that was just saved. */
export const remoteSaved = signal("");
export const remoteErr = signal("");
export const vercelToken = signal("");
export const vercelProjectId = signal("");
export const vercelTeamId = signal("");
export const daytonaApiKey = signal("");
export const daytonaApiUrl = signal("");
export type SandboxTab = "general" | "vercel" | "daytona" | "containers";
export const activeTab = signal<SandboxTab>("general");

interface AvailableBackendInfo {
	id: string;
	label: string;
	kind: string;
	available: boolean;
	installHint?: string;
	installCommand?: string;
}
export const availableBackendsList = signal<AvailableBackendInfo[]>([]);
export const defaultBackendId = signal("auto");
export const backendSaving = signal(false);

export function fetchAvailableBackends(): void {
	fetch("/api/sandbox/available-backends")
		.then((r) => r.json())
		.then((data) => {
			availableBackendsList.value = data.backends || [];
			defaultBackendId.value = data.default || "auto";
		})
		.catch(() => {
			/* ignore */
		});
}

export function currentSandbox(): SandboxInfoValue | null {
	return sandboxInfo.value as SandboxInfoValue | null;
}

export function sandboxRuntimeAvailable(): boolean {
	return (currentSandbox()?.backend || "none") !== "none";
}

/** Why the actions that need a container engine are blocked, if they are. */
export function blockedWithoutRuntime(): string | undefined {
	return sandboxRuntimeAvailable() ? undefined : t("images:noRuntimeHint");
}

async function responseErrorMessage(response: Response, fallback: string): Promise<string> {
	try {
		const payload = await response.json();
		return localizedApiErrorMessage(payload, fallback);
	} catch {
		try {
			const text = await response.text();
			return text || fallback;
		} catch {
			return fallback;
		}
	}
}

export function fetchImages(): void {
	loading.value = true;
	fetch("/api/images/cached")
		.then((r) => (r.ok ? r.json() : { images: [] }))
		.then((data) => {
			images.value = data.images || [];
		})
		.catch(() => {
			images.value = [];
		})
		.finally(() => {
			loading.value = false;
		});
}

export function deleteImage(tag: string): void {
	const encoded = encodeURIComponent(tag);
	fetch(`/api/images/cached/${encoded}`, { method: "DELETE" })
		.then((r) => {
			if (r.ok) fetchImages();
		})
		.catch(() => {
			/* ignore */
		});
}

export function pruneAll(): void {
	pruning.value = true;
	fetch("/api/images/cached", { method: "DELETE" })
		.then((r) => {
			if (r.ok) fetchImages();
		})
		.catch(() => {
			/* ignore */
		})
		.finally(() => {
			pruning.value = false;
		});
}

function doBuild(name: string, base: string, pkgs: string[]): void {
	buildOutcome.value = { tone: "busy", text: t("images:build.buildingImage") };
	fetch("/api/images/build", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name, base, packages: pkgs }),
	})
		.then((r) => r.json())
		.then((data) => {
			if (data.error) {
				buildOutcome.value = {
					tone: "error",
					text: localizedApiErrorMessage(data, t("common:errors.buildImageFailed")),
				};
			} else {
				buildOutcome.value = { tone: "ok", text: t("images:build.builtTag", { tag: data.tag }) };
				buildName.value = "";
				buildPackages.value = "";
				fetchImages();
			}
		})
		.catch((e: Error) => {
			buildOutcome.value = { tone: "error", text: e.message };
		})
		.finally(() => {
			building.value = false;
		});
}

export function buildImage(): void {
	const name = buildName.value.trim();
	if (!name) return;
	const base = buildBase.value.trim() || "ubuntu:25.10";
	const pkgs = buildPackages.value
		.trim()
		.split(/[\s,]+/)
		.filter(Boolean);
	if (pkgs.length === 0) {
		buildOutcome.value = { tone: "error", text: t("images:build.noPackages") };
		return;
	}
	building.value = true;
	buildWarning.value = "";
	buildOutcome.value = { tone: "busy", text: t("images:build.checkingPackages") };

	fetch("/api/images/check-packages", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ base, packages: pkgs }),
	})
		.then((r) => (r.ok ? r.json() : null))
		.then((data) => {
			const found = data?.found || {};
			const present = pkgs.filter((p) => found[p]);
			const missing = pkgs.filter((p) => !found[p]);

			if (present.length > 0 && missing.length === 0) {
				building.value = false;
				buildWarning.value = t("images:build.allPresent", { base, packages: present.join(", ") });
				buildOutcome.value = null;
				return;
			}

			if (present.length > 0) {
				buildWarning.value = t("images:build.partial", {
					base,
					present: present.join(", "),
					missing: missing.join(", "),
				});
			}

			doBuild(name, base, missing.length > 0 ? missing : pkgs);
		})
		.catch(() => {
			doBuild(name, base, pkgs);
		});
}

export function fetchContainers(): void {
	loadingContainers.value = true;
	fetch("/api/sandbox/containers")
		.then((r) => (r.ok ? r.json() : { containers: [] }))
		.then((data) => {
			containers.value = data.containers || [];
			containerError.value = "";
		})
		.catch(() => {
			containers.value = [];
		})
		.finally(() => {
			loadingContainers.value = false;
		});
}

export function stopContainer(name: string): void {
	fetch(`/api/sandbox/containers/${encodeURIComponent(name)}/stop`, { method: "POST" })
		.then((r) => {
			if (r.ok) fetchContainers();
		})
		.catch(() => {
			/* ignore */
		});
}

export function removeContainer(name: string): void {
	fetch(`/api/sandbox/containers/${encodeURIComponent(name)}`, { method: "DELETE" })
		.then(async (r) => {
			if (!r.ok) {
				const msg = await responseErrorMessage(r, r.statusText);
				containerError.value = t("images:build.deleteFailed", { name, error: msg });
				return;
			}
			fetchContainers();
		})
		.catch((e: Error) => {
			containerError.value = t("images:build.deleteFailed", { name, error: e.message });
		});
}

export function fetchDiskUsage(): void {
	fetch("/api/sandbox/disk-usage")
		.then((r) => (r.ok ? r.json() : null))
		.then((data) => {
			diskUsage.value = data?.usage || null;
		})
		.catch(() => {
			diskUsage.value = null;
		});
}

export function cleanAllContainers(): void {
	cleaningAll.value = true;
	fetch("/api/sandbox/containers/clean", { method: "POST" })
		.then(async (r) => {
			if (!r.ok) {
				const msg = await responseErrorMessage(r, r.statusText);
				containerError.value = t("images:build.cleanFailed", { error: msg });
				return;
			}
			fetchContainers();
			fetchDiskUsage();
		})
		.catch((e: Error) => {
			containerError.value = t("images:build.cleanFailed", { error: e.message });
		})
		.finally(() => {
			cleaningAll.value = false;
		});
}

export function restartDaemon(): void {
	restarting.value = true;
	fetch("/api/sandbox/daemon/restart", { method: "POST" })
		.then(async (r) => {
			if (!r.ok) {
				const msg = await responseErrorMessage(r, r.statusText);
				containerError.value = t("images:build.restartFailed", { error: msg });
				return;
			}
			fetchContainers();
			fetchDiskUsage();
		})
		.catch((e: Error) => {
			containerError.value = t("images:build.restartFailed", { error: e.message });
		})
		.finally(() => {
			restarting.value = false;
		});
}

function applySharedHomeConfig(config: SharedHomeConfig | null): void {
	const payload = config || {};
	sharedHomeEnabled.value = payload.enabled === true;
	sharedHomeMode.value = payload.mode || "off";
	sharedHomePath.value = payload.path || "";
	sharedHomeConfiguredPath.value = payload.configured_path || "";
}

export function fetchSharedHomeConfig(): void {
	sharedHomeLoading.value = true;
	sharedHomeErr.value = "";
	sharedHomeMsg.value = "";
	fetch("/api/sandbox/shared-home")
		.then(async (r) => {
			if (!r.ok) {
				throw new Error(await responseErrorMessage(r, t("common:errors.sharedFolderLoadFailed")));
			}
			return r.json();
		})
		.then((data) => {
			applySharedHomeConfig(data);
		})
		.catch((e: Error) => {
			sharedHomeErr.value = e.message;
		})
		.finally(() => {
			sharedHomeLoading.value = false;
		});
}

export function saveSharedHomeConfig(): void {
	sharedHomeSaving.value = true;
	sharedHomeErr.value = "";
	sharedHomeMsg.value = "";
	fetch("/api/sandbox/shared-home", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			enabled: sharedHomeEnabled.value,
			path: sharedHomePath.value || "",
		}),
	})
		.then(async (r) => {
			if (!r.ok) {
				throw new Error(await responseErrorMessage(r, t("common:errors.sharedFolderSaveFailed")));
			}
			return r.json();
		})
		.then((data) => {
			applySharedHomeConfig(data?.config || {});
			sharedHomeMsg.value = t("images:sharedSaved");
			const info = currentSandbox();
			if (info) {
				sandboxInfo.value = {
					...info,
					shared_home_enabled: sharedHomeEnabled.value,
					shared_home_dir: sharedHomePath.value,
				};
			}
		})
		.catch((e: Error) => {
			sharedHomeErr.value = e.message;
		})
		.finally(() => {
			sharedHomeSaving.value = false;
		});
}

export function fetchRemoteBackends(): void {
	remoteErr.value = "";
	fetch("/api/sandbox/remote-backends")
		.then(async (r) => {
			if (!r.ok) throw new Error(await responseErrorMessage(r, t("common:errors.remoteBackendLoadFailed")));
			return r.json() as Promise<RemoteBackendsConfig>;
		})
		.then((data) => {
			remoteConfig.value = data;
			vercelProjectId.value = data.vercel?.project_id || "";
			vercelTeamId.value = data.vercel?.team_id || "";
			daytonaApiUrl.value = data.daytona?.api_url || "https://app.daytona.io/api";
		})
		.catch((e: Error) => {
			remoteErr.value = e.message;
		});
}

export function saveRemoteBackend(backend: string, config: Record<string, unknown>): void {
	remoteSaving.value = backend;
	remoteErr.value = "";
	remoteSaved.value = "";
	fetch("/api/sandbox/remote-backends", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ backend, config }),
	})
		.then(async (r) => {
			if (!r.ok) throw new Error(await responseErrorMessage(r, t("common:errors.remoteBackendSaveFailed")));
			return r.json();
		})
		.then((data) => {
			if (data?.config) remoteConfig.value = data.config;
			if (backend !== "_global") {
				remoteSaved.value = backend;
				vercelToken.value = "";
				daytonaApiKey.value = "";
			}
		})
		.catch((e: Error) => {
			remoteErr.value = e.message;
		})
		.finally(() => {
			remoteSaving.value = "";
		});
}

export function saveDefaultImage(image: string): void {
	savingDefault.value = true;
	fetch("/api/images/default", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ image: image.trim() || null }),
	})
		.then((r) => (r.ok ? r.json() : null))
		.then((data) => {
			if (data) defaultImage.value = data.image;
		})
		.catch(() => {
			/* ignore */
		})
		.finally(() => {
			savingDefault.value = false;
		});
}

export function changeDefaultBackend(backendId: string): void {
	backendSaving.value = true;
	saveRemoteBackend("_global", { backend: backendId });
	defaultBackendId.value = backendId;
	setTimeout(() => {
		backendSaving.value = false;
	}, 1500);
}

export function resetSandboxPage(): void {
	images.value = [];
	containers.value = [];
	diskUsage.value = null;
	defaultImage.value = null;
	buildOutcome.value = null;
	buildWarning.value = "";
	containerError.value = "";
	sharedHomeEnabled.value = false;
	sharedHomeMode.value = "off";
	sharedHomePath.value = "";
	sharedHomeConfiguredPath.value = "";
	sharedHomeLoading.value = false;
	sharedHomeSaving.value = false;
	sharedHomeMsg.value = "";
	sharedHomeErr.value = "";
	activeTab.value = "general";
	availableBackendsList.value = [];
	remoteConfig.value = null;
	remoteSaving.value = "";
	remoteSaved.value = "";
	remoteErr.value = "";
	vercelToken.value = "";
	vercelProjectId.value = "";
	vercelTeamId.value = "";
	daytonaApiKey.value = "";
	daytonaApiUrl.value = "";
}
