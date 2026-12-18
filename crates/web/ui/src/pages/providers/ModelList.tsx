// ── LLMs page: a provider's models ───────────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { IconButton } from "../../components/ui/IconButton";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { copyToClipboard } from "../../ui";
import {
	type ConfiguredModel,
	filterModels,
	isStarred,
	type ProviderGroup,
	setModelEnabled,
	toggleStar,
} from "./state";

/** Above this many models the list gets a search field. */
const SEARCH_THRESHOLD = 6;

interface ModelRowProps {
	group: ProviderGroup;
	model: ConfiguredModel;
}

function ModelRow({ group, model }: ModelRowProps): VNode {
	const name = model.displayName || model.id;
	const starred = isStarred(group, model.id);
	const enabled = !model.disabled;
	return (
		<div
			className={`an-item providers-model flex-nowrap${model.disabled ? " opacity-60" : ""}`}
			data-testid="provider-model"
			data-model-id={model.id}
		>
			<IconButton
				icon={starred ? "star-filled" : "star"}
				label={starred ? t("providers:page.unstar", { model: name }) : t("providers:page.star", { model: name })}
				tone={starred ? "active" : "default"}
				pressed={starred}
				onClick={() => void toggleStar(group, model)}
				testId="provider-model-star"
			/>
			<div className="an-grow">
				<div className="flex items-center gap-2 min-w-0 flex-wrap">
					<span className="an-item__title truncate">{name}</span>
					{model.unsupported ? (
						<span className="an-badge an-badge--error" title={model.unsupportedReason || undefined}>
							<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
							{t("providers:unsupported")}
						</span>
					) : null}
					{model.supportsTools === false ? <span className="an-badge">{t("providers:chatOnly")}</span> : null}
				</div>
				<div className="flex items-center gap-1 min-w-0">
					<span className="an-mono text-ink-muted truncate">{model.id}</span>
					<IconButton
						icon="copy"
						label={t("providers:page.copyId", { model: name })}
						className="providers-model__copy"
						onClick={() => void copyToClipboard(model.id, t("providers:page.copied"))}
					/>
				</div>
				{model.unsupported && model.unsupportedReason ? (
					<div className="an-item__sub text-state-error">{model.unsupportedReason}</div>
				) : null}
			</div>
			<button
				type="button"
				role="switch"
				className={`an-switch${enabled ? " is-on" : ""}`}
				aria-checked={enabled}
				aria-label={
					enabled ? t("providers:page.disable", { model: name }) : t("providers:page.enable", { model: name })
				}
				title={enabled ? t("providers:page.disable", { model: name }) : t("providers:page.enable", { model: name })}
				onClick={() => void setModelEnabled(model, !enabled)}
			/>
		</div>
	);
}

interface ModelListProps {
	group: ProviderGroup;
}

export function ModelList({ group }: ModelListProps): VNode {
	const [query, setQuery] = useState("");
	if (group.models.length === 0) {
		return <div className="an-item an-item__sub">{t("providers:page.noModelsYet")}</div>;
	}
	const shown = filterModels(group.models, query);
	return (
		<div className="providers-models" data-testid="provider-models">
			{group.models.length > SEARCH_THRESHOLD ? (
				<div className="an-item">
					<span className="an-i an-i-search text-ink-muted" aria-hidden="true" />
					<input
						type="search"
						className="an-input an-grow"
						placeholder={t("providers:page.searchModels")}
						aria-label={t("providers:page.searchModelsIn", { name: group.displayName })}
						value={query}
						onInput={(event) => setQuery(targetValue(event))}
					/>
				</div>
			) : null}
			<div className="an-item an-item__sub">{t("providers:page.preferredHint")}</div>
			{shown.length === 0 ? (
				<div className="an-item an-item__sub">{t("providers:page.noMatches")}</div>
			) : (
				shown.map((model) => <ModelRow key={model.id} group={group} model={model} />)
			)}
		</div>
	);
}
