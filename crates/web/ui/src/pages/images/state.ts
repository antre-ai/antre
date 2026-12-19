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
export const defaultImageSaved = signal(false);
export const defaultImageError = signal("");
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
export const imageError = signal("");
/** Why the images are not known. */
export const imageListError = signal("");
export const containers = signal<ContainerInfo[]>([]);
export const loadingContainers = signal(false);
export const diskUsage = signal<DiskUsageInfo | null>(null);
export const cleaningAll = signal(false);
export const restarting = signal(false);
export const containerError = signal("");
/** Why the containers are not known. */
export const containerListError = signal("");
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

export interface AvailableBackendInfo {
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
/** The default that was just saved: the running server keeps the former one. */
export const backendSaved = signal("");
export const backendError = signal("");
export const backendsFailed = signal(false);

export async function fetchAvailableBackends(): Promise<void> {
	backendsFailed.value = false;
	try {
		const response = await fetch("/api/sandbox/available-backends");
		if (!response.ok) throw new Error(response.statusText);
		const data = await response.json();
		availableBackendsList.value = data.backends || [];
		defaultBackendId.value = data.default || "auto";
	} catch {
		backendsFailed.value = true;
	}
}

/**
 * What the server does when asked to restart the engine: with Apple's tool it stops every container, with Docker and
 * Podman it deletes the stopped ones. Null while the backends are not known.
 */
export function restartEffect(): "restart" | "clean" | null {
	const { value: backends } = availableBackendsList;
	if (backends.length === 0) return null;
	return backends.some((backend) => backend.id === "apple-container" && backend.available) ? "restart" : "clean";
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
		.then(async (r) => {
			if (!r.ok) throw new Error(await responseErrorMessage(r, r.statusText));
			return r.json();
		})
		.then((data) => {
			images.value = data.images || [];
			imageListError.value = "";
		})
		.catch((e: Error) => {
			images.value = [];
			imageListError.value = t("images:imagesFailed", { error: e.message });
		})
		.finally(() => {
			loading.value = false;
		});
}

/** What went wrong, or "" when the server did it. */
async function failureOf(path: string, init: RequestInit): Promise<string> {
	try {
		const response = await fetch(path, init);
		return response.ok ? "" : await responseErrorMessage(response, response.statusText || `HTTP ${response.status}`);
	} catch (error) {
		return (error as Error).message;
	}
}

export async function deleteImage(tag: string): Promise<void> {
	const error = await failureOf(`/api/images/cached/${encodeURIComponent(tag)}`, { method: "DELETE" });
	imageError.value = error && t("images:build.deleteFailed", { name: tag, error });
	if (!error) fetchImages();
}

export async function deleteAllImages(): Promise<void> {
	pruning.value = true;
	const error = await failureOf("/api/images/cached", { method: "DELETE" });
	pruning.value = false;
	imageError.value = error && t("images:pruneFailed", { error });
	fetchImages();
	fetchDiskUsage();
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
		.then(async (r) => {
			if (!r.ok) throw new Error(await responseErrorMessage(r, r.statusText));
			return r.json();
		})
		.then((data) => {
			containers.value = data.containers || [];
			containerError.value = "";
			containerListError.value = "";
		})
		.catch((e: Error) => {
			containers.value = [];
			// Without an engine the page already says what is missing.
			if (sandboxRuntimeAvailable()) containerListError.value = t("images:containersFailed", { error: e.message });
		})
		.finally(() => {
			loadingContainers.value = false;
		});
}

export async function stopContainer(name: string): Promise<void> {
	const error = await failureOf(`/api/sandbox/containers/${encodeURIComponent(name)}/stop`, { method: "POST" });
	if (error) containerError.value = t("images:stopFailed", { name, error });
	else fetchContainers();
}

export async function removeContainer(name: string): Promise<void> {
	const error = await failureOf(`/api/sandbox/containers/${encodeURIComponent(name)}`, { method: "DELETE" });
	if (error) containerError.value = t("images:build.deleteFailed", { name, error });
	else fetchContainers();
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

export async function cleanAllContainers(): Promise<void> {
	cleaningAll.value = true;
	const error = await failureOf("/api/sandbox/containers/clean", { method: "POST" });
	cleaningAll.value = false;
	if (error) {
		containerError.value = t("images:build.cleanFailed", { error });
		return;
	}
	fetchContainers();
	fetchDiskUsage();
}

export async function restartDaemon(): Promise<void> {
	restarting.value = true;
	const error = await failureOf("/api/sandbox/daemon/restart", { method: "POST" });
	restarting.value = false;
	if (error) {
		containerError.value = t("images:build.restartFailed", { error });
		return;
	}
	fetchContainers();
	fetchDiskUsage();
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

async function putRemoteBackend(backend: string, config: Record<string, unknown>): Promise<void> {
	const response = await fetch("/api/sandbox/remote-backends", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ backend, config }),
	});
	if (!response.ok) {
		throw new Error(await responseErrorMessage(response, t("common:errors.remoteBackendSaveFailed")));
	}
	const data = await response.json();
	if (data?.config) remoteConfig.value = data.config;
}

export async function saveRemoteBackend(backend: string, config: Record<string, unknown>): Promise<void> {
	remoteSaving.value = backend;
	remoteErr.value = "";
	remoteSaved.value = "";
	try {
		await putRemoteBackend(backend, config);
		remoteSaved.value = backend;
		vercelToken.value = "";
		daytonaApiKey.value = "";
	} catch (error) {
		remoteErr.value = (error as Error).message;
	} finally {
		remoteSaving.value = "";
	}
}

export async function saveDefaultImage(image: string): Promise<void> {
	savingDefault.value = true;
	defaultImageSaved.value = false;
	defaultImageError.value = "";
	try {
		const response = await fetch("/api/images/default", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ image: image.trim() || null }),
		});
		if (!response.ok) throw new Error(await responseErrorMessage(response, t("common:errors.saveFailed")));
		const data = await response.json();
		defaultImage.value = data.image;
		defaultImageSaved.value = true;
	} catch (error) {
		defaultImageError.value = (error as Error).message;
	} finally {
		savingDefault.value = false;
	}
}

/** Shows the choice at once, and goes back to the former one when it cannot be saved. */
export async function changeDefaultBackend(id: string): Promise<void> {
	const { value: former } = defaultBackendId;
	defaultBackendId.value = id;
	backendSaving.value = true;
	backendSaved.value = "";
	backendError.value = "";
	try {
		await putRemoteBackend("_global", { backend: id });
		backendSaved.value = id;
	} catch (error) {
		defaultBackendId.value = former;
		backendError.value = (error as Error).message;
	} finally {
		backendSaving.value = false;
	}
}

export function resetSandboxPage(): void {
	images.value = [];
	containers.value = [];
	diskUsage.value = null;
	defaultImage.value = null;
	defaultImageSaved.value = false;
	defaultImageError.value = "";
	backendSaved.value = "";
	backendError.value = "";
	imageError.value = "";
	imageListError.value = "";
	buildOutcome.value = null;
	buildWarning.value = "";
	containerError.value = "";
	containerListError.value = "";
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
