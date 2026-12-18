// ── `/model` arguments: models, then the provider's accounts ─

import { AUTO_ACCOUNT, accountLabel, currentStatus } from "../../account-choices";
import { accountStatusText, automaticHint } from "../../account-format";
import { t } from "../../i18n";
import { modelDisplayLabel } from "../../models";
import { choicesFor, providerOfModel } from "../../stores/account-store";
import { modelStore } from "../../stores/model-store";
import type { ModelInfo } from "../../types";

const MAX_COMPLETIONS = 20;

export interface ModelCompletion {
	/** What the row shows first. */
	name: string;
	description: string;
	/** The whole command once chosen. */
	insert: string;
	/** Something can still follow, so Enter completes instead of running. */
	more: boolean;
}

function accountCompletions(model: ModelInfo, typed: string): ModelCompletion[] {
	const choices = choicesFor(providerOfModel(model.id));
	if (!choices) return [];
	const wanted = typed.trim().toLowerCase();
	const rows = [
		{ name: AUTO_ACCOUNT, label: t("providers:accounts.automatic"), detail: automaticHint(choices.automatic) },
		...choices.accounts.map((account) => ({
			name: account.slug,
			label: accountLabel(account),
			detail: currentStatus(account) === "ready" ? "" : accountStatusText(account),
		})),
	];
	return rows
		.filter((row) => row.name.toLowerCase().startsWith(wanted) || row.label.toLowerCase().startsWith(wanted))
		.map((row) => ({
			name: row.name,
			description: [row.label === row.name ? "" : row.label, row.detail].filter(Boolean).join(" · "),
			insert: `/model ${model.id} ${row.name}`,
			more: false,
		}));
}

/** Rows for what is typed after `/model `. */
export function modelCompletions(args: string): ModelCompletion[] {
	const models = modelStore.models.value;
	const chosen = models.find((model) => args.startsWith(`${model.id} `));
	if (chosen) return accountCompletions(chosen, args.slice(chosen.id.length + 1));
	const wanted = args.trim().toLowerCase();
	return models
		.filter((model) => `${model.id} ${modelDisplayLabel(model)}`.toLowerCase().includes(wanted))
		.slice(0, MAX_COMPLETIONS)
		.map((model) => ({
			name: model.id,
			description: modelDisplayLabel(model) === model.id ? "" : modelDisplayLabel(model),
			insert: `/model ${model.id}`,
			more: Boolean(choicesFor(providerOfModel(model.id))),
		}));
}
