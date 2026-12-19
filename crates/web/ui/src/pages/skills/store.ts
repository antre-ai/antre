// ── Skills: data shared by the tabs, and the calls that change it ──

import { signal } from "@preact/signals";
import { type Answer, confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import * as S from "../../state";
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
export const enabledSkills = signal<SkillSummary[]>([]);
export const invalidSkills = signal<InvalidSkill[]>([]);
/** True from the start: the page asks as soon as it is drawn, and is not empty before the answer. */
export const loading = signal(true);
export const installProgresses = signal<InstallProgress[]>([]);
/** Null until the server has answered. */
export const bundledCategories = signal<BundledCategory[] | null>(null);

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

export function showFailure(res: RpcResponse | undefined): void {
	showToast(t("skills:failedGeneric", { error: res?.error?.message || t("common:errors.unknown") }), "error");
}

export function fetchAllAsync(): Promise<void> {
	loading.value = true;
	return fetch("/api/skills")
		.then((response) => response.json())
		.then((data: SkillsPayload) => {
			if (data.skills) enabledSkills.value = data.skills;
			if (data.repos) repos.value = data.repos;
			invalidSkills.value = Array.isArray(data.invalid) ? data.invalid : [];
		})
		.catch(() => undefined)
		.finally(() => {
			loading.value = false;
		});
}

export function fetchAll(): void {
	fetchAllAsync().catch(console.error);
}

export function fetchBundledCategories(): void {
	sendRpc<{ categories?: BundledCategory[] }>("skills.bundled.categories", {}).then((res) => {
		if (res?.ok) bundledCategories.value = res.payload?.categories || [];
		else bundledCategories.value ??= [];
	});
}

export function confirmDeleteSkill(name: string): Promise<Answer> {
	return confirmAction({
		title: t("skills:extra.deleteConfirm", { name }),
		text: t("skills:extra.deleteConfirmText"),
		confirmLabel: t("common:actions.delete"),
		tone: "danger",
	});
}

export async function emergencyDisableAllSkills(): Promise<void> {
	const yes = await confirmAction({
		title: t("skills:extra.disableAllConfirm"),
		confirmLabel: t("skills:extra.disableAll"),
		tone: "danger",
	});
	if (!yes) return;
	const res = await sendRpc<{ skills_disabled?: number }>("skills.emergency_disable", {});
	if (!res?.ok) {
		showToast(
			t("skills:emergencyDisableFailed", { error: res?.error?.message || t("common:errors.unknown") }),
			"error",
		);
		return;
	}
	showToast(t("skills:disabledCount", { count: res.payload?.skills_disabled || 0 }), "success");
	fetchAll();
}

export async function installRepo(source: string): Promise<void> {
	if (!source) return;
	if (!S.connected) {
		showToast(t("skills:notConnected"), "error");
		return;
	}
	const id = `skills-install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	startInstallProgress(id, source);
	const res = await sendRpc<{ installed?: unknown[] }>("skills.install", { source, op_id: id });
	if (res?.ok) {
		showToast(t("skills:installedReview", { source, count: res.payload?.installed?.length ?? 0 }), "success");
		fetchAll();
	} else {
		showFailure(res);
	}
	stopInstallProgress(id);
}

export async function exportRepo(source: string): Promise<void> {
	if (!S.connected) return;
	const res = await sendRpc("skills.repos.export", { source });
	if (res?.ok) showToast(t("skills:exported", { source }), "success");
	else showFailure(res);
}

export async function clearQuarantine(source: string): Promise<void> {
	if (!S.connected) return;
	const res = await sendRpc("skills.repos.unquarantine", { source });
	if (res?.ok) {
		showToast(t("skills:quarantineCleared", { source }), "success");
		fetchAll();
	} else {
		showFailure(res);
	}
}

export async function searchSkills(source: string, query: string): Promise<SkillSummary[]> {
	const response = await fetch(
		`/api/skills/search?source=${encodeURIComponent(source)}&q=${encodeURIComponent(query)}`,
	);
	const data: SkillsPayload = await response.json();
	return data.skills || [];
}
