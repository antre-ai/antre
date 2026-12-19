// ── The skills of this machine: search, filter, read, turn on or off ──

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useFocusAfterRemoval, useFocusInRow } from "../../components/keep-focus";
import { RowFailure } from "../../components/RowFailure";
import { RowMenu } from "../../components/RowMenu";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { SearchInput } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { contextMenuTrigger, type MenuSpec } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { Select } from "../../components/ui/Select";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useFailure } from "../../outcomes";
import { categoryLabel, isDiscoveredSource, SkillSource, skillSourceLabel } from "../../types/skill-source";
import { showToast } from "../../ui";
import { SkillFacts } from "./SkillFacts";
import {
	changeSkill,
	confirmDeleteSkill,
	failureText,
	fetchAll,
	fetchBundledCategories,
	isOff,
	loadFailed,
	loading,
	reasonOf,
	type SkillDetail,
	type SkillSummary,
	skills,
} from "./store";

const ALL = "";
const OTHER = "other";

function keyOf(skill: SkillSummary): string {
	return `${skill.source ?? ""}:${skill.name}`;
}

function categoryOf(skill: SkillSummary): string {
	return skill.category || OTHER;
}

function categoryOptions(all: SkillSummary[]): Array<{ value: string; label: string }> {
	const counts = new Map<string, number>();
	for (const skill of all) counts.set(categoryOf(skill), (counts.get(categoryOf(skill)) ?? 0) + 1);
	return [...counts]
		.map(([value, count]) => ({ value, label: `${categoryLabel(value)} (${count})` }))
		.sort((left, right) => left.label.localeCompare(right.label));
}

/** The row that is open, and what is known of its skill so far. */
interface Opened {
	key: string;
	detail?: SkillDetail;
	failure?: string;
}

function OpenedSkill({ opened, described }: { opened: Opened; described: boolean }): VNode {
	const { detail, failure } = opened;
	return (
		<div className="flex flex-col gap-3 pt-2">
			{failure ? <Notice tone="error">{failure}</Notice> : null}
			{detail ? <SkillFacts detail={detail} described={described} /> : null}
			{detail || failure ? null : <Loading />}
		</div>
	);
}

interface SkillRowProps {
	skill: SkillSummary;
	opened?: Opened;
	onToggle: () => void;
	onClose: () => void;
}

function SkillRow({ skill, opened, onToggle, onClose }: SkillRowProps): VNode {
	const busy = useSignal(false);
	const [failure, setFailure] = useFailure();
	const { name, source, category, description } = skill;
	const off = isOff(skill);
	const deletes = isDiscoveredSource(source);
	const actions = useFocusInRow();
	const origin = [source ? skillSourceLabel(source) : "", category ? categoryLabel(category) : ""].filter(Boolean);

	/** Deleting is for the server the same as disabling a skill that is a folder of this machine. */
	async function change(to: "enable" | "disable", done: string, failed: string): Promise<void> {
		busy.value = true;
		setFailure(null);
		const res = await changeSkill(to, name, source);
		busy.value = false;
		if (!res?.ok) {
			setFailure(t(failed, { name, error: reasonOf(res) }));
			return;
		}
		onClose();
		showToast(t(done, { name }), "success");
		fetchAll();
		// The server turns the category of a built-in skill on with it.
		if (source === SkillSource.Bundled) fetchBundledCategories();
	}

	async function remove(): Promise<void> {
		if (await confirmDeleteSkill(name)) await change("disable", "skills:extra.deleted", "skills:deleteSkillFailed");
	}

	const hasMenu = !(off || (deletes && skill.protected));
	const menu = (): MenuSpec | null => {
		if (!hasMenu || busy.value) return null;
		return {
			label: t("skills:actionsFor", { name }),
			items: [
				deletes
					? {
							id: "delete",
							label: t("common:actions.delete"),
							icon: "trash",
							danger: true,
							onSelect: () => void remove(),
						}
					: {
							id: "disable",
							label: t("common:actions.disable"),
							icon: "pause",
							onSelect: () => void change("disable", "skills:extra.disabled", "skills:disableSkillFailed"),
						},
			],
		};
	};

	let action: VNode | null = null;
	if (off) {
		action = (
			<Button
				size="sm"
				busy={busy.value}
				onClick={() => void change("enable", "skills:extra.enabled", "skills:enableSkillFailed")}
			>
				{t("common:actions.enable")}
			</Button>
		);
	} else if (hasMenu) {
		action = <RowMenu size="sm" label={t("skills:actionsFor", { name })} getMenu={menu} busy={busy.value} />;
	}

	return (
		<ListRow
			title={<span className="font-code">{name}</span>}
			badges={
				<>
					{off ? <Badge>{t("skills:off")}</Badge> : null}
					{deletes && skill.protected ? <Badge outline>{t("skills:protected")}</Badge> : null}
				</>
			}
			meta={
				<>
					{description ? <div>{description}</div> : null}
					{origin.length ? <div>{origin.join(" · ")}</div> : null}
				</>
			}
			error={failure ? <RowFailure lines={[failure]} /> : null}
			expanded={!!opened}
			onSelect={onToggle}
			actions={
				action ? (
					<div ref={actions} className="flex">
						{action}
					</div>
				) : null
			}
			{...contextMenuTrigger(() => (opened ? null : menu()))}
		>
			{opened ? <OpenedSkill opened={opened} described={!!description} /> : null}
		</ListRow>
	);
}

function countText(shown: SkillSummary[], all: SkillSummary[]): string {
	const total = all.length;
	if (shown.length < total) return t("skills:countOf", { count: shown.length, total });
	const on = all.filter((skill) => !isOff(skill)).length;
	return on < total ? t("skills:enabledOf", { count: on, total }) : String(total);
}

export function SkillList(): VNode | null {
	const all = skills.value;
	const open = useSignal<Opened | null>(null);
	const category = useSignal(ALL);
	const query = useSignal("");
	const list = useFocusAfterRemoval(all.length);

	if (!all.length) {
		if (loading.value) return <Loading block label={t("skills:loadingSkills")} />;
		if (loadFailed.value) return null;
		return (
			<EmptyState icon="puzzle" title={t("skills:noneYet")}>
				{t("skills:noneYetText")}
			</EmptyState>
		);
	}

	const options = categoryOptions(all);
	const chosen = options.some((option) => option.value === category.value) ? category.value : ALL;
	const words = query.value.trim().toLowerCase();
	const shown = all.filter(
		(skill) =>
			(chosen === ALL || categoryOf(skill) === chosen) &&
			`${skill.name}\n${skill.description ?? ""}`.toLowerCase().includes(words),
	);

	function close(): void {
		open.value = null;
	}

	async function toggle(skill: SkillSummary): Promise<void> {
		const key = keyOf(skill);
		if (open.value?.key === key) {
			close();
			return;
		}
		open.value = { key };
		const res = await sendRpc<SkillDetail>("skills.skill.detail", { source: skill.source, skill: skill.name });
		if (open.value?.key !== key) return;
		open.value = res?.ok && res.payload ? { key, detail: res.payload } : { key, failure: failureText(res) };
	}

	return (
		<Section
			title={
				<>
					{t("skills:availableTitle")} <span className="font-normal text-ink-muted">{countText(shown, all)}</span>
				</>
			}
		>
			<div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_14rem]">
				<SearchInput
					label={t("skills:searchSkills")}
					value={query.value}
					onInput={(value) => {
						query.value = value;
					}}
				/>
				{options.length > 1 ? (
					<Select
						aria-label={t("skills:category")}
						options={[{ value: ALL, label: t("skills:allCount", { count: all.length }) }, ...options]}
						value={chosen}
						onChange={(value) => {
							category.value = value;
						}}
					/>
				) : null}
			</div>
			<div ref={list} tabIndex={-1} className="outline-none">
				{shown.length ? (
					<List label={t("skills:availableTitle")}>
						{shown.map((skill) => {
							const key = keyOf(skill);
							return (
								<SkillRow
									key={key}
									skill={skill}
									opened={open.value?.key === key ? open.value : undefined}
									onToggle={() => void toggle(skill)}
									onClose={close}
								/>
							);
						})}
					</List>
				) : (
					<EmptyState
						icon="search"
						title={t("skills:noMatch")}
						action={
							<Button
								onClick={() => {
									query.value = "";
									category.value = ALL;
								}}
							>
								{t("skills:showAll")}
							</Button>
						}
					/>
				)}
			</div>
		</Section>
	);
}
