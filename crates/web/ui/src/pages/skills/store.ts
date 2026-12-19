// ── Skills: data shared by the tabs, and the calls that change it ──

import { signal } from "@preact/signals";
import { type Answer, confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcResponse } from "../../types";
import type { BundledCategory } from "../../types/skill-source";
import { showToast } from "../../ui";
import type { InvalidSkill } from "./InvalidSkills";

export interface SkillSummary {
	name: string;
	description?: string;
	category?: string;
	source?: string;
	enabled?: boolean;
	protected?: boolean;
	display_name?: string;
}

export interface SkillDetail extends SkillSummary {
	body?: string;
	author?: string;
	version?: string;
	homepage?: string;
	commit_sha?: string;
}

export interface RepoSummary {
	source: string;
	skill_count: number;
	enabled_count: number;
	trusted_count?: number;
	quarantined?: boolean;
	orphaned?: boolean;
	repo_name?: string;
	provenance?: { original_source?: string; original_commit_sha?: string; imported_from?: string };
	quarantine_reason?: string;
}

interface InstallProgress {
	id: string;
	source: string;
}

interface SkillsPayload {
	skills?: SkillSummary[];
	repos?: RepoSummary[];
	invalid?: InvalidSkill[];
}

export const repos = signal<RepoSummary[]>([]);
/** Every skill on this machine, also the built-in ones that are off. */
export const skills = signal<SkillSummary[]>([]);
export const invalidSkills = signal<InvalidSkill[]>([]);
/** True from the start: the page asks as soon as it is drawn, and is not empty before the answer. */
export const loading = signal(true);
/** The last list could not be read: what is shown may be old, or nothing. */
export const loadFailed = signal(false);
export const installProgresses = signal<InstallProgress[]>([]);
/** Null until the server has answered. */
export const bundledCategories = signal<BundledCategory[] | null>(null);
/** Why the categories could not be read. */
export const categoriesFailure = signal<string | null>(null);

/** An install downloads a whole repository, which the server takes the time for. */
export const INSTALL_TIMEOUT_MS = 5 * 60_000;

export function shortSha(sha: string | null | undefined): string {
	return sha?.slice(0, 12) || "";
}

export function startInstallProgress(id: string, source: string): void {
	if (installProgresses.value.some((progress) => progress.id === id)) return;
	installProgresses.value = [...installProgresses.value, { id, source }];
}

export function stopInstallProgress(id: string): void {
	installProgresses.value = installProgresses.value.filter((progress) => progress.id !== id);
}

/** One code stands for most refusals of the server: only its own sentence then says why. */
export function reasonOf(res: RpcResponse | undefined): string {
	const error = res?.error;
	if (error?.code === "INTERNAL" && error.serverMessage) return error.serverMessage;
	return error?.message || t("common:errors.unknown");
}

/** What a row or a panel says when the skill it opens cannot be read. */
export function failureText(res: RpcResponse | undefined): string {
	return t("skills:openFailed", { error: reasonOf(res) });
}

let lastChange: Promise<unknown> = Promise.resolve();

/** One change after the other: for each of them the server reads the list of skills, then writes it whole. */
export function changeSkill(change: "enable" | "disable", skill: string, source?: string): Promise<RpcResponse> {
	const turn = lastChange.then(() => sendRpc(`skills.skill.${change}`, { source, skill }));
	lastChange = turn.catch(() => undefined);
	return turn;
}

/** On this machine, but not offered to the agents. */
export function isOff(skill: SkillSummary): boolean {
	return skill.enabled === false;
}

export async function fetchAllAsync(): Promise<void> {
	loading.value = true;
	try {
		const response = await fetch("/api/skills");
		if (!response.ok) throw new Error(`/api/skills answered ${response.status}`);
		const data: SkillsPayload = await response.json();
		if (data.skills) skills.value = data.skills;
		if (data.repos) repos.value = data.repos;
		invalidSkills.value = Array.isArray(data.invalid) ? data.invalid : [];
		loadFailed.value = false;
	} catch (cause) {
		console.error("The skills could not be read", cause);
		loadFailed.value = true;
	} finally {
		loading.value = false;
	}
}

export function fetchAll(): void {
	fetchAllAsync().catch(console.error);
}

export function fetchBundledCategories(): void {
	sendRpc<{ categories?: BundledCategory[] }>("skills.bundled.categories", {}).then((res) => {
		if (res?.ok) bundledCategories.value = res.payload?.categories || [];
		categoriesFailure.value = res?.ok ? null : reasonOf(res);
	});
}

export function confirmDeleteSkill(name: string): Promise<Answer> {
	return confirmAction({
		title: t("skills:extra.deleteConfirm", { name }),
		text: t("skills:extra.deleteConfirmText"),
		confirmLabel: t("skills:extra.deleteSkill"),
		tone: "danger",
	});
}

/** Resolves to what went wrong, if anything did. */
export async function emergencyDisableAllSkills(): Promise<string | null> {
	const yes = await confirmAction({
		title: t("skills:extra.disableAllConfirm"),
		text: t("skills:extra.disableAllText"),
		confirmLabel: t("skills:extra.disableAll"),
		tone: "danger",
	});
	if (!yes) return null;
	const res = await sendRpc<{ disabled?: number }>("skills.emergency_disable", {});
	if (!res?.ok) return t("skills:emergencyDisableFailed", { error: reasonOf(res) });
	showToast(t("skills:disabledCount", { count: res.payload?.disabled ?? 0 }), "success");
	fetchAll();
	return null;
}

/** Resolves to what went wrong, if anything did. */
export async function installRepo(source: string): Promise<string | null> {
	const id = `skills-install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	startInstallProgress(id, source);
	const res = await sendRpc<{ installed?: unknown[] }>("skills.install", { source, op_id: id }, INSTALL_TIMEOUT_MS);
	if (res?.ok) await fetchAllAsync();
	stopInstallProgress(id);
	if (!res?.ok) return t("skills:installFailed", { name: source, error: reasonOf(res) });
	showToast(t("skills:installedReview", { source, count: res.payload?.installed?.length ?? 0 }), "success");
	return null;
}

export async function searchSkills(source: string, query: string): Promise<SkillSummary[]> {
	const response = await fetch(
		`/api/skills/search?source=${encodeURIComponent(source)}&q=${encodeURIComponent(query)}`,
	);
	if (!response.ok) throw new Error(`/api/skills/search answered ${response.status}`);
	const data: SkillsPayload = await response.json();
	return data.skills || [];
}
