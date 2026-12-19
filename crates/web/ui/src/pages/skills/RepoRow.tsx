// ── An installed repository and the skills in it ─────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RowFailure } from "../../components/RowFailure";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { CopyField } from "../../components/ui/CopyButton";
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
import { Picture } from "./Picture";
import { repoHref, repoOwner, repoPicture } from "./repo-links";
import { SkillDetailPanel } from "./SkillDetailPanel";
import {
	failureText,
	fetchAll,
	fetchAllAsync,
	type RepoSummary,
	reasonOf,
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

interface SkillsOfRepoProps {
	repo: RepoSummary;
	/** Null until they are read. */
	skills: SkillSummary[] | null;
	/** Reads them again; set when they could not be read. */
	onRetry?: () => void;
	onEnabled: (name: string, enabled: boolean) => void;
}

function SkillsOfRepo({ repo, skills, onRetry, onEnabled }: SkillsOfRepoProps): VNode {
	const { source } = repo;
	const query = useSignal("");
	const found = useSignal<SkillSummary[] | null>(null);
	const searchFailed = useSignal(false);
	const enabling = useSignal<string | null>(null);
	const failure = useSignal<{ name: string; text: string } | null>(null);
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
		searchFailed.value = false;
		if (timer.current) clearTimeout(timer.current);
		if (!words) return;
		timer.current = setTimeout(() => {
			searchSkills(source, words).then(
				(result) => {
					if (query.value.trim() === words) found.value = result;
				},
				(cause: unknown) => {
					console.error("The skills could not be searched", cause);
					if (query.value.trim() === words) searchFailed.value = true;
				},
			);
		}, SEARCH_DELAY_MS);
	}

	function markEnabled(name: string, enabled: boolean): void {
		onEnabled(name, enabled);
		found.value = found.value?.map((skill) => (skill.name === name ? { ...skill, enabled } : skill)) ?? null;
	}

	async function showDetail(name: string): Promise<void> {
		opener.current = document.activeElement as HTMLElement | null;
		failure.value = null;
		const res = await sendRpc<SkillDetail>("skills.skill.detail", { source, skill: name });
		if (!(res?.ok && res.payload)) {
			failure.value = { name, text: failureText(res) };
			return;
		}
		detail.value = res.payload;
		markEnabled(name, !!res.payload.enabled);
	}

	async function enable(name: string): Promise<void> {
		enabling.value = name;
		failure.value = null;
		const res = await sendRpc("skills.skill.enable", { source, skill: name });
		enabling.value = null;
		if (!res?.ok) {
			failure.value = { name, text: failureText(res) };
			return;
		}
		markEnabled(name, true);
		fetchAll();
	}

	const searched = !!query.value.trim();
	const shown = searched ? found.value : skills;
	const blocked = repo.quarantined ? t("skills:quarantinedCannotEnable") : undefined;
	const unreadable = searched ? searchFailed.value : !!onRetry;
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
					<Notice
						tone="error"
						title={t("skills:repoUnreadable")}
						actions={
							<Button size="sm" onClick={searched ? () => search(query.value) : onRetry}>
								{t("common:actions.retry")}
							</Button>
						}
					/>
				) : shown === null ? (
					<Loading />
				) : null}
				{shown?.length === 0 ? (
					<EmptyState compact title={searched ? t("skills:noMatch") : t("skills:noSkillsInRepo")} />
				) : null}
				{shown?.length ? (
					<List label={t("skills:skillsOf", { source })} className="max-h-96 overflow-y-auto">
						{shown.map((skill) => (
							<ListRow
								key={skill.name}
								title={<span className="font-code">{skill.display_name || skill.name}</span>}
								badges={skill.enabled ? <Badge tone="ok">{t("skills:on")}</Badge> : null}
								meta={skill.description}
								error={failure.value?.name === skill.name ? <RowFailure lines={[failure.value.text]} /> : null}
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
												disabled={!!enabling.value && enabling.value !== skill.name}
												disabledReason={blocked}
												onClick={() => void enable(skill.name)}
											>
												{t("common:actions.enable")}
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
	const unreadable = useSignal(false);
	const working = useSignal<Work | null>(null);
	const failures = useSignal<string[]>([]);
	const bundlePath = useSignal<string | null>(null);
	const toEnable = skills.value?.filter((skill) => !skill.enabled).length ?? total - enabledCount;

	async function run(work: Work, job: () => Promise<void>): Promise<void> {
		if (working.value) return;
		working.value = work;
		failures.value = [];
		try {
			await job();
		} finally {
			working.value = null;
		}
	}

	async function readSkills(): Promise<SkillSummary[] | null> {
		unreadable.value = false;
		try {
			skills.value = await searchSkills(source, "");
		} catch (cause) {
			console.error("The skills of a repository could not be read", cause);
			unreadable.value = true;
			return null;
		}
		return skills.value;
	}

	function toggle(): void {
		expanded.value = !expanded.value;
		if (expanded.value && !skills.value?.length) void readSkills();
	}

	async function askToEnableAll(): Promise<void> {
		let waiting: SkillSummary[] = [];
		await run("enable", async () => {
			const all = skills.value ?? (await readSkills());
			if (all) waiting = all.filter((skill) => !skill.enabled);
			else failures.value = [t("skills:repoUnreadable")];
		});
		if (!waiting.length) return;
		const yes = await confirmAction({
			title: t("skills:extra.enableAllConfirm", { count: waiting.length, source }),
			text: t("skills:extra.enableAllText"),
			confirmLabel: t("skills:enableAll"),
		});
		if (yes) await run("enable", () => enable(waiting));
	}

	async function enable(waiting: SkillSummary[]): Promise<void> {
		let done = 0;
		for (const { name: skill } of waiting) {
			const res = await sendRpc("skills.skill.enable", { source, skill });
			if (res?.ok) done += 1;
			else failures.value = [...failures.value, t("skills:enableSkillFailed", { name: skill, error: reasonOf(res) })];
		}
		if (done) showToast(t("skills:enabledCount", { count: done }), "success");
		// The counts come from the server, not from what was asked.
		await Promise.all([readSkills(), fetchAllAsync()]);
	}

	async function exportBundle(): Promise<void> {
		bundlePath.value = null;
		const res = await sendRpc<{ path?: string }>("skills.repos.export", { source }, EXPORT_TIMEOUT_MS);
		if (!res?.ok) failures.value = [failureText(res)];
		else if (res.payload?.path) bundlePath.value = res.payload.path;
		else showToast(t("skills:exported", { source }), "success");
	}

	async function askToLeaveQuarantine(): Promise<void> {
		const yes = await confirmAction({
			title: t("skills:extra.clearQuarantineConfirm", { source }),
			text: t("skills:extra.clearQuarantineText"),
			confirmLabel: t("skills:clearQuarantine"),
		});
		if (yes) await run("quarantine", leaveQuarantine);
	}

	async function leaveQuarantine(): Promise<void> {
		const res = await sendRpc("skills.repos.unquarantine", { source });
		if (!res?.ok) {
			failures.value = [failureText(res)];
			return;
		}
		showToast(t("skills:quarantineCleared", { source }), "success");
		fetchAll();
	}

	async function askToRemove(): Promise<void> {
		const yes = await confirmAction({
			title: t("skills:extra.removeRepoConfirm", { source: name }),
			text: total ? t("skills:extra.removeRepoText", { count: total }) : t("skills:extra.removeFolderText"),
			confirmLabel: t("skills:extra.removeRepo"),
			tone: "danger",
		});
		if (yes) await run("remove", remove);
	}

	async function remove(): Promise<void> {
		const res = await sendRpc("skills.repos.remove", { source });
		if (res?.ok) fetchAll();
		else failures.value = [failureText(res)];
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
							onSelect: () => void run("export", exportBundle),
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
			error={failures.value.length ? <RowFailure lines={failures.value} /> : null}
			expanded={orphan ? undefined : expanded.value}
			onSelect={orphan ? undefined : toggle}
			{...contextMenuTrigger(() => (expanded.value ? null : menu()))}
			actions={
				<>
					{working.value === "export" ? <Loading label={t("skills:exporting")} /> : null}
					{working.value === "remove" ? <Loading label={t("skills:removing")} /> : null}
					{!orphan && toEnable > 0 ? (
						<Button
							size="sm"
							busy={working.value === "enable"}
							disabledReason={repo.quarantined ? t("skills:quarantinedCannotEnable") : undefined}
							onClick={() => void askToEnableAll()}
						>
							{t("skills:enableAll")}
						</Button>
					) : null}
					{repo.quarantined ? (
						<Button size="sm" busy={working.value === "quarantine"} onClick={() => void askToLeaveQuarantine()}>
							{t("skills:clearQuarantine")}
						</Button>
					) : null}
					<MenuButton size="sm" label={t("skills:actionsFor", { name })} getMenu={menu} />
				</>
			}
		>
			{bundlePath.value ? (
				<Notice
					tone="ok"
					className="mt-2"
					title={t("skills:exported", { source })}
					onDismiss={() => {
						bundlePath.value = null;
					}}
				>
					<CopyField label={t("skills:bundlePath")} value={bundlePath.value} />
				</Notice>
			) : null}
			{expanded.value ? (
				<div className="flex flex-col gap-3 pt-2">
					<Provenance repo={repo} />
					<SkillsOfRepo
						repo={repo}
						skills={skills.value}
						onRetry={unreadable.value ? () => void readSkills() : undefined}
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
