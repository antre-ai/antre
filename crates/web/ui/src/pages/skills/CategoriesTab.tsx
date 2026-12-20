// ── Categories of built-in skills, on or off ─────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { MultiChoiceCards } from "../../components/ui/ChoiceCards";
import { RetryNotice } from "../../components/ui/Failures";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useFailures } from "../../outcomes";
import { reasonOf } from "../../refusal";
import { categoryDescription, categoryLabel } from "../../types/skill-source";
import { categoryIcon } from "./category-icons";
import { bundledCategories, categoriesFailure, fetchAll, fetchBundledCategories } from "./store";

interface CategoriesTabProps {
	/** In the first setup: adds the buttons that turn all of them on or off, and leaves the title to the step. */
	setup?: boolean;
}

export function CategoriesTab({ setup = false }: CategoriesTabProps): VNode {
	const toggling = useSignal<string[]>([]);
	/** What all of them are being turned into. */
	const changingAll = useSignal<boolean | null>(null);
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

	async function change(name: string, enabled: boolean): Promise<void> {
		if (toggling.value.includes(name)) return;
		toggling.value = [...toggling.value, name];
		failures.set(name, null);
		const res = await sendRpc("skills.bundled.toggle_category", { category: name, enabled });
		toggling.value = toggling.value.filter((other) => other !== name);
		if (!res?.ok) {
			failures.set(name, t("skills:categoryFailed", { name: categoryLabel(name), error: reasonOf(res?.error) }));
			return;
		}
		bundledCategories.value =
			bundledCategories.value?.map((category) => (category.name === name ? { ...category, enabled } : category)) ??
			null;
	}

	async function changeAll(enabled: boolean): Promise<void> {
		const names = categories?.filter((category) => category.enabled !== enabled).map((category) => category.name) ?? [];
		changingAll.value = enabled;
		await Promise.all(names.map((name) => change(name, enabled)));
		changingAll.value = null;
		fetchAll();
	}

	const count = t("skills:enabledOf", { count: on.length, total: categories.length });
	const allButton = (enabled: boolean): VNode => (
		<Button
			size="sm"
			busy={changingAll.value === enabled}
			disabled={toggling.value.length > 0 && changingAll.value !== enabled}
			onClick={() => void changeAll(enabled)}
		>
			{t(enabled ? "onboarding:skills.enableAll" : "onboarding:skills.disableAll")}
		</Button>
	);

	return (
		<Section
			title={
				setup ? (
					count
				) : (
					<>
						{t("skills:bundledTitle")} <span className="font-normal text-ink-muted">{count}</span>
					</>
				)
			}
			hint={t("skills:bundledDescription")}
			actions={
				setup ? (
					<>
						{allButton(true)}
						{allButton(false)}
					</>
				) : null
			}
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
				onChange={(names, toggled) => void change(toggled, names.includes(toggled)).then(fetchAll)}
			/>
		</Section>
	);
}
