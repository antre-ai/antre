// ── Enabled skills: search, filter, read, turn off ───────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { SearchInput } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Section } from "../../components/ui/Page";
import { Select } from "../../components/ui/Select";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { categoryLabel, isDiscoveredSource, SkillSource } from "../../types/skill-source";
import { showToast } from "../../ui";
import { useFocusAfterRemoval } from "./focus-after-removal";
import { SkillDetailPanel } from "./SkillDetailPanel";
import {
	confirmDeleteSkill,
	enabledSkills,
	fetchAll,
	loading,
	type SkillDetail,
	type SkillSummary,
	showFailure,
} from "./store";

const ALL = "";
const OTHER = "other";

function keyOf(skill: SkillSummary): string {
	return `${skill.source ?? ""}:${skill.name}`;
}

function categoryOf(skill: SkillSummary): string {
	return skill.category || OTHER;
}

function categoryOptions(skills: SkillSummary[]): Array<{ value: string; label: string }> {
	const counts = new Map<string, number>();
	for (const skill of skills) counts.set(categoryOf(skill), (counts.get(categoryOf(skill)) ?? 0) + 1);
	return [...counts]
		.map(([value, count]) => ({ value, label: `${categoryLabel(value)} (${count})` }))
		.sort((left, right) => left.label.localeCompare(right.label));
}

interface SkillRowProps {
	skill: SkillSummary;
	showCategory: boolean;
	/** Undefined when the row is closed, null while what it shows is on its way. */
	detail: SkillDetail | null | undefined;
	onToggle: () => void;
	onClose: () => void;
}

function SkillRow({ skill, showCategory, detail, onToggle, onClose }: SkillRowProps): VNode {
	const busy = useSignal(false);
	const { name, source, category } = skill;
	const deletes = isDiscoveredSource(source);

	async function turnOff(): Promise<void> {
		if (deletes && !(await confirmDeleteSkill(name))) return;
		busy.value = true;
		const res = await sendRpc("skills.skill.disable", { source, skill: name });
		busy.value = false;
		if (!res?.ok) {
			showFailure(res);
			return;
		}
		onClose();
		showToast(deletes ? t("skills:extra.deleted", { name }) : t("skills:extra.disabled", { name }), "success");
		fetchAll();
	}

	return (
		<ListRow
			title={<span className="font-code">{name}</span>}
			badges={
				<>
					{source ? <Badge outline>{source}</Badge> : null}
					{category && showCategory ? <Badge outline>{categoryLabel(category)}</Badge> : null}
				</>
			}
			meta={skill.description}
			expanded={detail !== undefined}
			onSelect={onToggle}
			actions={
				source === SkillSource.Bundled ? null : (
					<Button
						size="sm"
						variant={deletes ? "danger" : "neutral"}
						busy={busy.value}
						disabledReason={deletes && skill.protected ? t("skills:protectedCannotDelete", { name }) : undefined}
						onClick={() => void turnOff()}
					>
						{deletes ? t("common:actions.delete") : t("common:actions.disable")}
					</Button>
				)
			}
		>
			{detail === null ? <Loading /> : null}
			{detail ? (
				<SkillDetailPanel detail={detail} source={detail.source} onClose={onClose} onChanged={onClose} />
			) : null}
		</ListRow>
	);
}

export function EnabledSkills(): VNode {
	const skills = enabledSkills.value;
	const open = useSignal<{ key: string; detail: SkillDetail | null } | null>(null);
	const category = useSignal(ALL);
	const query = useSignal("");
	const list = useFocusAfterRemoval(skills.length);

	if (!skills.length) {
		return loading.value ? (
			<Loading block label={t("skills:loadingSkills")} />
		) : (
			<EmptyState icon="puzzle" title={t("skills:noneEnabled")}>
				{t("skills:noneEnabledText")}
			</EmptyState>
		);
	}

	const options = categoryOptions(skills);
	const chosen = options.some((option) => option.value === category.value) ? category.value : ALL;
	const words = query.value.trim().toLowerCase();
	const shown = skills.filter(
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
		open.value = { key, detail: null };
		const res = await sendRpc<SkillDetail>("skills.skill.detail", { source: skill.source, skill: skill.name });
		if (open.value?.key !== key) return;
		if (res?.ok && res.payload) {
			open.value = { key, detail: res.payload };
			return;
		}
		close();
		showFailure(res);
	}

	return (
		<Section
			title={
				<>
					{t("skills:enabledTitle")}{" "}
					<span className="font-normal text-ink-muted">
						{shown.length === skills.length
							? `(${skills.length})`
							: t("skills:countOf", { count: shown.length, total: skills.length })}
					</span>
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
						options={[{ value: ALL, label: t("skills:allCount", { count: skills.length }) }, ...options]}
						value={chosen}
						onChange={(value) => {
							category.value = value;
						}}
					/>
				) : null}
			</div>
			<div ref={list} tabIndex={-1} className="outline-none">
				{shown.length ? (
					<List label={t("skills:enabledTitle")}>
						{shown.map((skill) => {
							const key = keyOf(skill);
							return (
								<SkillRow
									key={key}
									skill={skill}
									showCategory={chosen === ALL}
									detail={open.value?.key === key ? open.value.detail : undefined}
									onToggle={() => void toggle(skill)}
									onClose={close}
								/>
							);
						})}
					</List>
				) : (
					<EmptyState icon="search" title={t("skills:noMatch")} />
				)}
			</div>
		</Section>
	);
}
