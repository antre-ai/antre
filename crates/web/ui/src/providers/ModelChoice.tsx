// The models to add, once the provider has answered with its list.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { type Choice, MultiChoiceCards } from "../components/ui/ChoiceCards";
import { Fieldset } from "../components/ui/Field";
import { SearchInput } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { EmptyState } from "../components/ui/States";
import { t } from "../i18n";
import { showOutcome } from "./outcome";
import { type Credentials, saveProvider } from "./save-provider";
import { isShown, type SetupStep, showStep } from "./setup";
import { errorText } from "./shared";
import type { ModelEntry, ProviderInfo } from "./types";

/** Above this many models the list gets a search field. */
const SEARCH_THRESHOLD = 5;

interface ModelChoiceOptions {
	provider: ProviderInfo;
	models: ModelEntry[];
	/** What is saved along with the models; null when it is stored already. */
	credentials: Credentials | null;
	onBack: () => void;
}

interface ModelChoice {
	provider: ProviderInfo;
	models: ModelEntry[];
	query: Signal<string>;
	selected: Signal<string[]>;
	saving: Signal<boolean>;
	error: Signal<string>;
}

function matchingModels(models: ModelEntry[], query: string): ModelEntry[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return models;
	return models.filter(
		({ id, displayName }) => displayName.toLowerCase().includes(needle) || id.toLowerCase().includes(needle),
	);
}

function modelOption({ id, displayName, supportsTools }: ModelEntry): Choice<string> {
	return {
		value: id,
		title: displayName,
		meta: <span className="font-code">{id}</span>,
		badges: supportsTools ? <Badge tone="info">{t("providers:badges.tools")}</Badge> : null,
	};
}

function ModelFields({ choice }: { choice: ModelChoice }): VNode {
	const { provider, models, query, selected, error } = choice;
	const shown = matchingModels(models, query.value);
	const count = selected.value.length;
	const allShown = shown.length > 0 && shown.every(({ id }) => selected.value.includes(id));

	function select(ids: string[]): void {
		selected.value = ids;
		error.value = "";
	}

	function toggleShown(): void {
		const ids = shown.map(({ id }) => id);
		const others = selected.value.filter((id) => !ids.includes(id));
		select(allShown ? others : [...others, ...ids]);
	}

	return (
		<>
			<Fieldset legend={t("providers:modal.selectModelsToAdd")} hint={t("providers:modal.selectModelsHint")}>
				<div className="flex items-center gap-2">
					{models.length > SEARCH_THRESHOLD ? (
						<SearchInput
							className="min-w-0 flex-1"
							label={t("providers:page.searchModelsIn", { name: provider.displayName })}
							placeholder={t("providers:page.searchModels")}
							value={query.value}
							onInput={(value) => {
								query.value = value;
							}}
							onKeyDown={(event) => {
								// Enter would add the models before they are all chosen.
								if (event.key === "Enter") event.preventDefault();
							}}
						/>
					) : null}
					<Button onClick={toggleShown}>
						{allShown ? t("providers:modal.deselectAll") : t("providers:modal.selectAll")}
					</Button>
				</div>
				{shown.length === 0 ? (
					<EmptyState compact title={t("providers:selectModel.noMatches")} />
				) : (
					<div className="-m-1 max-h-[38dvh] overflow-y-auto p-1">
						<MultiChoiceCards
							layout="list"
							label={t("providers:modal.selectModelsToAdd")}
							values={selected.value}
							onChange={select}
							options={shown.map(modelOption)}
						/>
					</div>
				)}
				<div className="text-small text-ink-muted" aria-live="polite">
					{count === 0 ? t("providers:validation.noneSelected") : t("providers:validation.selected", { count })}
				</div>
			</Fieldset>
			{error.value ? <Notice tone="error">{error.value}</Notice> : null}
		</>
	);
}

export function showModelChoice({ provider, models, credentials, onBack }: ModelChoiceOptions): void {
	const choice: ModelChoice = {
		provider,
		models,
		query: signal(""),
		selected: signal([]),
		saving: signal(false),
		error: signal(""),
	};
	const title = t("providers:modal.selectModelsTitle", { provider: provider.displayName });

	async function save(): Promise<void> {
		const modelIds = choice.selected.value;
		if (choice.saving.value) return;
		if (modelIds.length === 0) {
			choice.error.value = t("providers:modal.selectAtLeastOne");
			return;
		}
		choice.error.value = "";
		choice.saving.value = true;
		try {
			const saved = await saveProvider({ provider, credentials, modelIds });
			if (isShown(step)) showConfigured(title, saved.displayName, modelIds.length, saved.timedOut);
		} catch (error) {
			choice.error.value = errorText(error, "providers:failedToSave");
		} finally {
			choice.saving.value = false;
		}
	}

	const step: SetupStep = {
		title: () => title,
		content: () => <ModelFields choice={choice} />,
		action: () => (
			<Button type="submit" variant="primary" busy={choice.saving.value}>
				{choice.saving.value ? t("common:actions.saving") : t("common:actions.continue")}
			</Button>
		),
		onSubmit: () => void save(),
		onBack,
	};
	showStep(step);
}

export function showConfigured(title: string, provider: string, modelCount: number, timedOut = false): void {
	showOutcome({
		title,
		message:
			modelCount > 1
				? t("providers:modal.configuredWithModels", { provider, count: modelCount })
				: t("providers:modal.configured", { provider }),
		hint: timedOut ? t("providers:modal.slowModel") : undefined,
	});
}
