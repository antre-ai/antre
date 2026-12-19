// ── An installed repository and the skills in it ─────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { SearchInput } from "../../components/ui/Input";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import { repoAvatarUrl, repoHref } from "./repo-links";
import { SkillDetailPanel } from "./SkillDetailPanel";
import {
	clearQuarantine,
	exportRepo,
	fetchAll,
	fetchAllAsync,
	type RepoSummary,
	type SkillDetail,
	type SkillSummary,
	searchSkills,
	shortSha,
	showFailure,
} from "./store";

const SEARCH_DELAY_MS = 200;

function Provenance({ repo }: { repo: RepoSummary }): VNode | null {
	const { provenance } = repo;
	const items: KeyValueItem[] = [];
	if (provenance?.original_source)
		items.push({ label: t("skills:originalSource"), value: provenance.original_source, mono: true });
	if (provenance?.original_commit_sha)
		items.push({
			label: t("skills:originalCommit"),
			value: shortSha(provenance.original_commit_sha),
			mono: true,
			copy: provenance.original_commit_sha,
		});
	if (provenance?.imported_from)
		items.push({ label: t("skills:importedFrom"), value: provenance.imported_from, mono: true });
	return (
		<>
			{repo.quarantined ? (
				<Notice tone="warn" title={t("skills:quarantined")}>
					{repo.quarantine_reason}
				</Notice>
			) : null}
			{items.length ? <KeyValue items={items} /> : null}
		</>
	);
}

interface SkillsOfRepoProps {
	repo: RepoSummary;
	/** Null until they are read. */
	skills: SkillSummary[] | null;
	onEnabled: (name: string, enabled: boolean) => void;
}

function SkillsOfRepo({ repo, skills, onEnabled }: SkillsOfRepoProps): VNode {
	const { source } = repo;
	const query = useSignal("");
	const found = useSignal<SkillSummary[] | null>(null);
	const enabling = useSignal<string | null>(null);
	const detail = useSignal<SkillDetail | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const panel = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLElement | null>(null);

	useEffect(
		() => () => {
			if (timer.current) clearTimeout(timer.current);
		},
		[],
	);

	// The panel takes the place of the list that opened it, and gives it back.
	const opened = detail.value?.name;
	useEffect(() => {
		if (opened) panel.current?.focus();
		else opener.current?.focus();
	}, [opened]);

	function search(value: string): void {
		const words = value.trim();
		query.value = value;
		detail.value = null;
		opener.current = null;
		found.value = null;
		if (timer.current) clearTimeout(timer.current);
		if (!words) return;
		timer.current = setTimeout(() => {
			searchSkills(source, words).then((result) => {
				if (query.value.trim() === words) found.value = result;
			}, console.error);
		}, SEARCH_DELAY_MS);
	}

	function markEnabled(name: string, enabled: boolean): void {
		onEnabled(name, enabled);
		found.value = found.value?.map((skill) => (skill.name === name ? { ...skill, enabled } : skill)) ?? null;
	}

	async function showDetail(name: string): Promise<void> {
		if (!detail.value) opener.current = document.activeElement as HTMLElement | null;
		const res = await sendRpc<SkillDetail>("skills.skill.detail", { source, skill: name });
		if (!(res?.ok && res.payload)) {
			showFailure(res);
			return;
		}
		detail.value = res.payload;
		markEnabled(name, !!res.payload.enabled);
	}

	async function enable(name: string): Promise<void> {
		if (enabling.value) {
			showToast(t("skills:installInProgress"), "error");
			return;
		}
		enabling.value = name;
		const res = await sendRpc("skills.skill.enable", { source, skill: name });
		enabling.value = null;
		if (!res?.ok) {
			showFailure(res);
			return;
		}
		markEnabled(name, true);
		fetchAll();
	}

	const shown = query.value.trim() ? found.value : skills;
	return (
		<>
			<SearchInput
				label={t("skills:extra.searchIn", { source })}
				disabled={repo.orphaned}
				value={query.value}
				onInput={search}
			/>
			{detail.value ? (
				<SkillDetailPanel
					panelRef={panel}
					detail={detail.value}
					source={source}
					onClose={() => {
						detail.value = null;
					}}
					onChanged={() => void (detail.value && showDetail(detail.value.name))}
				/>
			) : null}
			<div hidden={!!detail.value}>
				{shown === null && !repo.orphaned ? <Loading /> : null}
				{shown?.length === 0 ? <EmptyState compact title={t("skills:noMatch")} /> : null}
				{shown?.length ? (
					<List label={t("skills:skillsOf", { source })} className="max-h-96 overflow-y-auto">
						{shown.map((skill) => (
							<ListRow
								key={skill.name}
								title={<span className="font-code">{skill.display_name || skill.name}</span>}
								badges={skill.enabled ? <Badge tone="ok">{t("skills:installedBadge")}</Badge> : null}
								meta={skill.description}
								onSelect={() => void showDetail(skill.name)}
								actions={
									<>
										<Button size="sm" onClick={() => void showDetail(skill.name)}>
											{t("skills:view")}
										</Button>
										{skill.enabled ? null : (
											<Button
												size="sm"
												variant="primary"
												busy={enabling.value === skill.name}
												onClick={() => void enable(skill.name)}
											>
												{t("skills:install")}
											</Button>
										)}
									</>
								}
							/>
						))}
					</List>
				) : null}
			</div>
		</>
	);
}

function Trust({ repo }: { repo: RepoSummary }): VNode | null {
	const { trusted_count: trusted, skill_count: total } = repo;
	if (typeof trusted !== "number" || total === 0) return null;
	return trusted === total ? (
		<Badge tone="ok">trusted</Badge>
	) : (
		<Badge tone="warn">{`${trusted}/${total} trusted`}</Badge>
	);
}

type Work = "enable" | "export" | "quarantine" | "remove";

export function RepoRow({ repo }: { repo: RepoSummary }): VNode {
	const { source, skill_count: total, enabled_count: enabledCount } = repo;
	const orphan = repo.orphaned === true;
	const name = (orphan && repo.repo_name) || source;
	const expanded = useSignal(false);
	const skills = useSignal<SkillSummary[] | null>(null);
	const working = useSignal<Work | null>(null);
	const toEnable = skills.value?.filter((skill) => !skill.enabled).length ?? total - enabledCount;

	async function run(work: Work, job: () => Promise<void>): Promise<void> {
		if (working.value) return;
		working.value = work;
		try {
			await job();
		} catch (cause) {
			console.error(cause);
		} finally {
			working.value = null;
		}
	}

	async function readSkills(): Promise<SkillSummary[]> {
		const read = await searchSkills(source, "");
		skills.value = read;
		return read;
	}

	function toggle(): void {
		expanded.value = !expanded.value;
		if (expanded.value && !orphan && !skills.value?.length) readSkills().catch(console.error);
	}

	async function enableAll(): Promise<void> {
		const waiting = (skills.value ?? (await readSkills())).filter((skill) => !skill.enabled);
		if (!waiting.length) return;
		const yes = await confirmAction({
			title: t("skills:extra.enableAllConfirm", { count: waiting.length }),
			confirmLabel: t("skills:installAll"),
		});
		if (!yes) return;
		let done = 0;
		for (const { name: skill } of waiting) {
			const res = await sendRpc("skills.skill.enable", { source, skill });
			if (res?.ok) {
				done += 1;
				continue;
			}
			const error = res?.error?.message || t("common:errors.unknown");
			showToast(t("skills:installSkillFailed", { name: skill, error }), "error");
		}
		if (done) showToast(t("skills:installedCount", { count: done }), "success");
		// The counts come from the server, not from what was asked.
		await Promise.all([readSkills(), fetchAllAsync()]);
	}

	async function leaveQuarantine(): Promise<void> {
		const yes = await confirmAction({
			title: t("skills:extra.clearQuarantineConfirm", { source }),
			confirmLabel: t("skills:clearQuarantine"),
		});
		if (yes) await clearQuarantine(source);
	}

	async function remove(): Promise<void> {
		const res = await sendRpc("skills.repos.remove", { source });
		if (res?.ok) fetchAll();
		else showFailure(res);
	}

	const menu = (): MenuSpec => ({
		label: t("skills:repoMenu", { source: name }),
		items: [
			...(orphan
				? []
				: [
						{
							id: "export",
							label: t("skills:export"),
							icon: "download" as const,
							onSelect: () => void run("export", () => exportRepo(source)),
						},
					]),
			{
				id: "remove",
				label: t("skills:remove"),
				icon: "trash",
				danger: true,
				onSelect: () => void run("remove", remove),
			},
		],
	});
	const href = orphan ? null : repoHref(source);
	return (
		<ListRow
			leading={orphan ? "folder" : <img src={repoAvatarUrl(source)} alt="" className="size-8 rounded-corner-m" />}
			title={<span className="font-code">{name}</span>}
			badges={<Trust repo={repo} />}
			meta={
				<>
					<div>
						{enabledCount}/{total} {t("skills:enabled")}
					</div>
					{href ? (
						<ExternalLink href={href} className="relative">
							{href.replace(/^https?:\/\//, "")}
						</ExternalLink>
					) : null}
				</>
			}
			expanded={expanded.value}
			onSelect={toggle}
			{...contextMenuTrigger(menu)}
			actions={
				<>
					{working.value === "export" ? <Loading label={t("skills:exporting")} /> : null}
					{working.value === "remove" ? <Loading label={t("skills:removing")} /> : null}
					{!orphan && toEnable > 0 ? (
						<Button size="sm" busy={working.value === "enable"} onClick={() => void run("enable", enableAll)}>
							{t("skills:installAll")}
						</Button>
					) : null}
					{repo.quarantined ? (
						<Button
							size="sm"
							busy={working.value === "quarantine"}
							onClick={() => void run("quarantine", leaveQuarantine)}
						>
							{t("skills:clearQuarantine")}
						</Button>
					) : null}
					<MenuButton size="sm" label={t("skills:repoMenu", { source: name })} getMenu={menu} />
				</>
			}
		>
			{expanded.value ? (
				<div className="flex flex-col gap-3 pt-2">
					<Provenance repo={repo} />
					<SkillsOfRepo
						repo={repo}
						skills={skills.value}
						onEnabled={(changed, enabled) => {
							skills.value =
								skills.value?.map((skill) => (skill.name === changed ? { ...skill, enabled } : skill)) ?? null;
						}}
					/>
				</div>
			) : null}
		</ListRow>
	);
}
