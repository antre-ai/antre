// ── Categories of built-in skills, on or off ─────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { MultiChoiceCards } from "../../components/ui/ChoiceCards";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { categoryDescription, categoryLabel } from "../../types/skill-source";
import { categoryIcon } from "./category-icons";
import { bundledCategories, fetchAll, showFailure } from "./store";

export function CategoriesTab(): VNode {
	const toggling = useSignal<string | null>(null);
	const categories = bundledCategories.value;
	if (!categories) return <Loading block />;
	if (!categories.length) return <EmptyState icon="puzzle" title={t("skills:noCategories")} />;

	const on = categories.filter((category) => category.enabled).map((category) => category.name);

	async function toggle(name: string): Promise<void> {
		if (toggling.value) return;
		const enabled = !on.includes(name);
		toggling.value = name;
		const res = await sendRpc("skills.bundled.toggle_category", { category: name, enabled });
		toggling.value = null;
		if (!res?.ok) {
			showFailure(res);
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
						{t("skills:categoriesEnabled", { enabled: on.length, total: categories.length })}
					</span>
				</>
			}
			hint={t("skills:bundledDescription")}
		>
			<MultiChoiceCards
				label={t("skills:bundledTitle")}
				options={categories.map(({ name, count }) => ({
					value: name,
					title: `${categoryLabel(name)} (${count})`,
					meta: categoryDescription(name),
					icon: categoryIcon(name),
					busy: toggling.value === name,
				}))}
				values={on}
				onChange={(_names, toggled) => void toggle(toggled)}
			/>
		</Section>
	);
}
