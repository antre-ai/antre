// ── An installed repository and the skills in it ─────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { CopyField } from "../../components/ui/CopyButton";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { RetryNotice, RowFailure } from "../../components/ui/Failures";
import { SearchInput } from "../../components/ui/Input";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { type JobEnd, useFailure, useJob } from "../../outcomes";
import { reasonOf, withReason } from "../../refusal";
import { showToast } from "../../ui";
import { Picture } from "./Picture";
import { repoHref, repoOwner, repoPicture } from "./repo-links";
import { SkillDetailPanel } from "./SkillDetailPanel";
import {
	changeSkill,
	failureText,
	fetchAll,
	fetchAllAsync,
	type RepoSummary,
	type SkillDetail,
	type SkillSummary,
	searchSkills,
	shortSha,
} from "./store";

const SEARCH_DELAY_MS = 200;
/** A bundle holds every file of the repository. */
const EXPORT_TIMEOUT_MS = 60_000;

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

interface RepoSkillRowProps {
	source: string;
	skill: SkillSummary;
	/** Why it cannot be enabled. */
	blocked?: string;
	/** Resolves to what went wrong, if anything did. */
	onView: () => Promise<string | null>;
	onEnabled: () => void;
}

function RepoSkillRow({ source, skill, blocked, onView, onEnabled }: RepoSkillRowProps): VNode {
	const reading = useSignal(false);
	const enabling = useSignal(false);
	const [failure, setFailure] = useFailure();
	const { name } = skill;

	async function view(): Promise<void> {
		if (reading.value) return;
		reading.value = true;
		setFailure(null);
		const unread = await onView();
		reading.value = false;
		setFailure(unread);
	}

	async function enable(): Promise<void> {
		enabling.value = true;
		setFailure(null);
		const res = await changeSkill("enable", name, source);
		enabling.value = false;
		if (!res?.ok) {
			setFailure(t("skills:enableSkillFailed", { name, error: reasonOf(res?.error) }));
			return;
		}
		onEnabled();
		fetchAll();
	}

	return (
		<ListRow
			title={<span className="font-code">{skill.display_name || name}</span>}
			badges={skill.enabled ? <Badge tone="ok">{t("skills:on")}</Badge> : null}
			meta={skill.description}
			error={failure ? <RowFailure>{failure}</RowFailure> : null}
			onSelect={() => void view()}
			nameActions
			actions={
				<>
					<Button size="sm" busy={reading.value} onClick={() => void view()}>
						{t("skills:view")}
					</Button>
					{skill.enabled ? null : (
						<Button size="sm" busy={enabling.value} disabledReason={blocked} onClick={() => void enable()}>
							{t("common:actions.enable")}
						</Button>
					)}
				</>
			}
		/>
	);
}

interface SkillsOfRepoProps {
	repo: RepoSummary;
	/** Null until they are read. */
	skills: SkillSummary[] | null;
	/** Why they could not be read. */
	failure: string | null;
	onRetry: () => Promise<unknown>;
	onEnabled: (name: string, enabled: boolean) => void;
}

function SkillsOfRepo({ repo, skills, failure, onRetry, onEnabled }: SkillsOfRepoProps): VNode {
	const { source } = repo;
	const query = useSignal("");
	const found = useSignal<SkillSummary[] | null>(null);
	/** Why the search was refused. */
	const searchFailure = useSignal<string | null>(null);
	const retrying = useSignal(false);
	const detail = useSignal<SkillDetail | null>(null);
	/** The skill asked for last: a search drops it. */
	const wanted = useRef<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const panel = useRef<HTMLDivElement>(null);

	useEffect(
		() => () => {
			if (timer.current) clearTimeout(timer.current);
			wanted.current = null;
		},
		[],
	);

	// The panel takes the place of the list that opened it.
	const opened = detail.value?.name;
	useLayoutEffect(() => {
		if (opened) panel.current?.focus();
	}, [opened]);

	async function find(words: string): Promise<void> {
		try {
			const result = await searchSkills(source, words);
			if (query.value.trim() !== words) return;
			found.value = result;
			searchFailure.value = null;
		} catch (cause) {
			console.error("The skills could not be searched", cause);
			if (query.value.trim() === words) searchFailure.value = reasonOf(cause);
		}
	}

	async function retry(): Promise<void> {
		const words = query.value.trim();
		retrying.value = true;
		await (words ? find(words) : onRetry());
		retrying.value = false;
	}

	function search(value: string): void {
		const words = value.trim();
		query.value = value;
		detail.value = null;
		wanted.current = null;
		found.value = null;
		searchFailure.value = null;
		if (timer.current) clearTimeout(timer.current);
		if (!words) return;
		timer.current = setTimeout(() => void find(words), SEARCH_DELAY_MS);
	}

	function markEnabled(name: string, enabled: boolean): void {
		onEnabled(name, enabled);
		found.value = found.value?.map((skill) => (skill.name === name ? { ...skill, enabled } : skill)) ?? null;
	}

	async function showDetail(name: string): Promise<string | null> {
		wanted.current = name;
		const res = await sendRpc<SkillDetail>("skills.skill.detail", { source, skill: name });
		if (wanted.current !== name) return null;
		if (!(res?.ok && res.payload)) return failureText(res);
		detail.value = res.payload;
		markEnabled(name, !!res.payload.enabled);
		return null;
	}

	const searched = !!query.value.trim();
	const shown = searched ? found.value : skills;
	const blocked = repo.quarantined ? t("skills:quarantinedCannotEnable") : undefined;
	const unreadable = searched ? searchFailure.value : failure;
	return (
		<>
			<SearchInput label={t("skills:extra.searchIn", { source })} value={query.value} onInput={search} />
			{detail.value ? (
				<SkillDetailPanel
					panelRef={panel}
					detail={detail.value}
					source={source}
					blocked={blocked}
					onClose={() => {
						detail.value = null;
					}}
					onEnabled={(enabled) => {
						if (!detail.value) return;
						markEnabled(detail.value.name, enabled);
						detail.value = { ...detail.value, enabled };
					}}
				/>
			) : null}
			<div hidden={!!detail.value}>
				{unreadable ? (
					<RetryNotice title={t("skills:repoUnreadable")} retrying={retrying.value} onRetry={retry}>
						{unreadable}
					</RetryNotice>
				) : shown === null ? (
					<Loading />
				) : null}
				{shown?.length === 0 ? (
					<EmptyState compact title={searched ? t("skills:noMatch") : t("skills:noSkillsInRepo")} />
				) : null}
				{shown?.length ? (
					<List label={t("skills:skillsOf", { source })} className="max-h-96 overflow-y-auto">
						{shown.map((skill) => (
							<RepoSkillRow
								key={skill.name}
								source={source}
								skill={skill}
								blocked={blocked}
								onView={() => showDetail(skill.name)}
								onEnabled={() => markEnabled(skill.name, true)}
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
		<Badge tone="ok">{t("skills:trusted")}</Badge>
	) : (
		<Badge tone="warn">{t("skills:trustedOf", { count: trusted, total })}</Badge>
	);
}

type Work = "enable" | "export" | "quarantine" | "remove";

export function RepoRow({ repo }: { repo: RepoSummary }): VNode {
	const { source, skill_count: total, enabled_count: enabledCount } = repo;
	const orphan = repo.orphaned === true;
	const name = (orphan && repo.repo_name) || source;
	const expanded = useSignal(false);
	const skills = useSignal<SkillSummary[] | null>(null);
	/** Why its skills could not be read. */
	const unreadable = useSignal<string | null>(null);
	const job = useJob<Work>(`skills:repo:${source}`);
	const { working } = job;
	const toEnable = skills.value?.filter((skill) => !skill.enabled).length ?? total - enabledCount;

	async function readSkills(): Promise<SkillSummary[] | null> {
		try {
			skills.value = await searchSkills(source, "");
			unreadable.value = null;
		} catch (cause) {
			console.error("The skills of a repository could not be read", cause);
			unreadable.value = reasonOf(cause);
			return null;
		}
		return skills.value;
	}

	function toggle(): void {
		expanded.value = !expanded.value;
		if (!expanded.value || skills.value?.length) return;
		unreadable.value = null;
		void readSkills();
	}

	async function askToEnableAll(): Promise<void> {
		let waiting: SkillSummary[] = [];
		await job.run("enable", async () => {
			const all = skills.value ?? (await readSkills());
			if (!all) return { failures: [withReason(t("skills:repoUnreadable"), unreadable.value)] };
			waiting = all.filter((skill) => !skill.enabled);
			return {};
		});
		if (!waiting.length) return;
		const yes = await confirmAction({
			title: t("skills:extra.enableAllConfirm", { count: waiting.length, source }),
			text: t("skills:extra.enableAllText"),
			confirmLabel: t("skills:enableAll"),
		});
		if (yes) await job.run("enable", () => enable(waiting));
	}

	async function enable(waiting: SkillSummary[]): Promise<JobEnd> {
		const failures: string[] = [];
		let done = 0;
		for (const { name: skill } of waiting) {
			const res = await changeSkill("enable", skill, source);
			if (res?.ok) done += 1;
			else failures.push(t("skills:enableSkillFailed", { name: skill, error: reasonOf(res?.error) }));
		}
		if (done) showToast(t("skills:enabledCount", { count: done }), "success");
		// The counts come from the server, not from what was asked.
		await Promise.all([readSkills(), fetchAllAsync()]);
		return { failures };
	}

	async function exportBundle(): Promise<void> {
		job.forget();
		await job.run("export", async () => {
			const res = await sendRpc<{ path?: string }>("skills.repos.export", { source }, EXPORT_TIMEOUT_MS);
			if (!res?.ok) return { failures: [t("skills:exportFailed", { name: source, error: reasonOf(res?.error) })] };
			const news = t("skills:exported", { source });
			if (res.payload?.path) return { result: res.payload.path, news };
			showToast(news, "success");
			return {};
		});
	}

	async function askToLeaveQuarantine(): Promise<void> {
		const yes = await confirmAction({
			title: t("skills:extra.clearQuarantineConfirm", { source }),
			text: t("skills:extra.clearQuarantineText"),
			confirmLabel: t("skills:clearQuarantine"),
		});
		if (yes) await job.run("quarantine", leaveQuarantine);
	}

	async function leaveQuarantine(): Promise<JobEnd> {
		const res = await sendRpc("skills.repos.unquarantine", { source });
		if (!res?.ok) return { failures: [t("skills:quarantineKept", { name: source, error: reasonOf(res?.error) })] };
		showToast(t("skills:quarantineCleared", { source }), "success");
		await fetchAllAsync();
		return {};
	}

	async function askToRemove(): Promise<void> {
		const yes = await confirmAction({
			title: t("skills:extra.removeRepoConfirm", { source: name }),
			text: total ? t("skills:extra.removeRepoText", { count: total }) : t("skills:extra.removeFolderText"),
			confirmLabel: t("skills:extra.removeRepo"),
			tone: "danger",
		});
		if (yes) await job.run("remove", remove);
	}

	async function remove(): Promise<JobEnd> {
		const res = await sendRpc("skills.repos.remove", { source });
		if (!res?.ok) return { failures: [t("skills:removeFailed", { name, error: reasonOf(res?.error) })] };
		await fetchAllAsync();
		return {};
	}

	const menu = (): MenuSpec => ({
		label: t("skills:actionsFor", { name }),
		items: [
			...(orphan
				? []
				: [
						{
							id: "export",
							label: t("skills:export"),
							icon: "download" as const,
							onSelect: () => void exportBundle(),
						},
					]),
			{
				id: "remove",
				label: t("skills:remove"),
				icon: "trash",
				danger: true,
				onSelect: () => void askToRemove(),
			},
		],
	});
	const href = orphan ? null : repoHref(source);
	return (
		<ListRow
			leading={orphan ? "folder" : <Picture src={repoPicture(source)} name={repoOwner(source)} />}
			title={<span className="font-code">{name}</span>}
			badges={<Trust repo={repo} />}
			meta={
				href ? (
					<>
						<div>{t("skills:enabledOf", { count: enabledCount, total })}</div>
						<ExternalLink href={href} className="relative">
							{href.replace(/^https?:\/\//, "")}
						</ExternalLink>
					</>
				) : (
					t("skills:orphaned")
				)
			}
			error={job.failures.length ? <RowFailure>{job.failures}</RowFailure> : null}
			expanded={orphan ? undefined : expanded.value}
			onSelect={orphan ? undefined : toggle}
			{...contextMenuTrigger(() => (expanded.value || working ? null : menu()))}
			nameActions
			actions={
				<>
					{working === "export" ? <Loading label={t("skills:exporting")} /> : null}
					{working === "remove" ? <Loading label={t("skills:removing")} /> : null}
					{!orphan && toEnable > 0 ? (
						<Button
							size="sm"
							busy={working === "enable"}
							disabled={!!working && working !== "enable"}
							disabledReason={repo.quarantined ? t("skills:quarantinedCannotEnable") : undefined}
							onClick={() => void askToEnableAll()}
						>
							{t("skills:enableAll")}
						</Button>
					) : null}
					{repo.quarantined ? (
						<Button
							size="sm"
							busy={working === "quarantine"}
							disabled={!!working && working !== "quarantine"}
							onClick={() => void askToLeaveQuarantine()}
						>
							{t("skills:clearQuarantine")}
						</Button>
					) : null}
					<MenuButton label={t("skills:actionsFor", { name })} getMenu={menu} busy={!!working} />
				</>
			}
		>
			{job.result ? (
				<Notice tone="ok" className="mt-2" title={t("skills:exported", { source })} onDismiss={job.forget}>
					<CopyField label={t("skills:bundlePath")} value={job.result} />
				</Notice>
			) : null}
			{expanded.value ? (
				<div className="flex flex-col gap-3 pt-2">
					<Provenance repo={repo} />
					<SkillsOfRepo
						repo={repo}
						skills={skills.value}
						failure={unreadable.value}
						onRetry={readSkills}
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
