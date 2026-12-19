// ── Categories of built-in skills, on or off ─────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { RetryNotice } from "../../components/RetryNotice";
import { MultiChoiceCards } from "../../components/ui/ChoiceCards";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useFailures } from "../../outcomes";
import { categoryDescription, categoryLabel } from "../../types/skill-source";
import { categoryIcon } from "./category-icons";
import { bundledCategories, categoriesFailure, fetchAll, fetchBundledCategories, reasonOf } from "./store";

export function CategoriesTab(): VNode {
	const toggling = useSignal<string[]>([]);
	const failures = useFailures();
	const categories = bundledCategories.value;
	if (categoriesFailure.value) {
		return (
			<RetryNotice title={t("skills:categoriesFailed")} onRetry={fetchBundledCategories}>
				{categoriesFailure.value}
			</RetryNotice>
		);
	}
	if (!categories) return <Loading block />;
	if (!categories.length) return <EmptyState icon="puzzle" title={t("skills:noCategories")} />;

	const on = categories.filter((category) => category.enabled).map((category) => category.name);

	async function toggle(name: string): Promise<void> {
		if (toggling.value.includes(name)) return;
		const enabled = !on.includes(name);
		toggling.value = [...toggling.value, name];
		failures.set(name, null);
		const res = await sendRpc("skills.bundled.toggle_category", { category: name, enabled });
		toggling.value = toggling.value.filter((other) => other !== name);
		if (!res?.ok) {
			failures.set(name, t("skills:categoryFailed", { name: categoryLabel(name), error: reasonOf(res) }));
			return;
		}
		bundledCategories.value =
			bundledCategories.value?.map((category) => (category.name === name ? { ...category, enabled } : category)) ??
			null;
		fetchAll();
	}

	return (
		<Section
			title={
				<>
					{t("skills:bundledTitle")}{" "}
					<span className="font-normal text-ink-muted">
						{t("skills:enabledOf", { count: on.length, total: categories.length })}
					</span>
				</>
			}
			hint={t("skills:bundledDescription")}
		>
			{failures.lines.length ? (
				<Notice tone="error">
					{failures.lines.map((line) => (
						<div key={line}>{line}</div>
					))}
				</Notice>
			) : null}
			<MultiChoiceCards
				label={t("skills:bundledTitle")}
				options={categories.map(({ name, count }) => ({
					value: name,
					title: `${categoryLabel(name)} (${count})`,
					meta: categoryDescription(name),
					icon: categoryIcon(name),
					busy: toggling.value.includes(name),
				}))}
				values={on}
				onChange={(_names, toggled) => void toggle(toggled)}
			/>
		</Section>
	);
}
