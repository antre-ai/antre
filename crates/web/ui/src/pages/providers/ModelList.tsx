import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Switch } from "../../components/ui/Checkbox";
import { CopyButton } from "../../components/ui/CopyButton";
import { IconButton } from "../../components/ui/IconButton";
import { SearchInput } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { EmptyState } from "../../components/ui/States";
import { t } from "../../i18n";
import { DetailSection } from "./DetailSection";
import {
	type ConfiguredModel,
	filterModels,
	isStarred,
	type ProviderGroup,
	providerRefusals,
	setModelEnabled,
	toggleStar,
} from "./state";

/** Above this many models the list gets a search field. */
const SEARCH_THRESHOLD = 6;

interface ModelRowProps {
	group: ProviderGroup;
	model: ConfiguredModel;
}

/** The last change of this model, when the server refused it. */
function refusedChange({ group, model }: ModelRowProps): string {
	const refusal = providerRefusals.value.get(group.provider);
	return refusal?.modelId === model.id ? refusal.message : "";
}

function ModelErrors({ model, refused }: { model: ConfiguredModel; refused: string }): VNode {
	return (
		<>
			{model.unsupported && model.unsupportedReason ? <div>{model.unsupportedReason}</div> : null}
			{refused ? <div role="alert">{refused}</div> : null}
		</>
	);
}

function ModelRow({ group, model }: ModelRowProps): VNode {
	const name = model.displayName || model.id;
	const starred = isStarred(group, model.id);
	const enabled = !model.disabled;
	const refused = refusedChange({ group, model });
	return (
		<ListRow
			data-testid="provider-model"
			data-model-id={model.id}
			// A disabled row is faded, and what was refused must stay easy to read.
			disabled={model.disabled && !refused}
			leading={
				<IconButton
					icon={starred ? "star-filled" : "star"}
					label={starred ? t("providers:page.unstar", { model: name }) : t("providers:page.star", { model: name })}
					tone={starred ? "active" : "default"}
					pressed={starred}
					onClick={() => void toggleStar(group, model)}
					testId="provider-model-star"
				/>
			}
			title={name}
			badges={
				<>
					{model.unsupported ? (
						<Badge size="sm" tone="error" icon="x">
							{t("providers:unsupported")}
						</Badge>
					) : null}
					{model.supportsTools === false ? <Badge size="sm">{t("providers:chatOnly")}</Badge> : null}
				</>
			}
			meta={
				<span className="flex items-center gap-1">
					<span className="font-code">{model.id}</span>
					<CopyButton iconOnly text={model.id} label={t("providers:page.copyId", { model: name })} />
				</span>
			}
			error={<ModelErrors model={model} refused={refused} />}
			actions={
				<Switch
					hideLabel
					label={enabled ? t("providers:page.disable", { model: name }) : t("providers:page.enable", { model: name })}
					checked={enabled}
					onChange={(checked) => void setModelEnabled(group, model, checked)}
				/>
			}
		/>
	);
}

interface ModelListProps {
	group: ProviderGroup;
}

export function ModelList({ group }: ModelListProps): VNode {
	const [query, setQuery] = useState("");
	const title = t("providers:page.models");
	if (group.models.length === 0) {
		return (
			<DetailSection title={title}>
				<EmptyState compact title={t("providers:page.noModelsYet")} />
			</DetailSection>
		);
	}
	const shown = filterModels(group.models, query);
	return (
		<DetailSection title={title} hint={t("providers:page.preferredHint")} data-testid="provider-models">
			{group.models.length > SEARCH_THRESHOLD ? (
				<SearchInput
					label={t("providers:page.searchModelsIn", { name: group.displayName })}
					placeholder={t("providers:page.searchModels")}
					value={query}
					onInput={setQuery}
				/>
			) : null}
			{shown.length === 0 ? (
				<EmptyState compact title={t("providers:page.noMatches")} />
			) : (
				<List label={title}>
					{shown.map((model) => (
						<ModelRow key={model.id} group={group} model={model} />
					))}
				</List>
			)}
		</DetailSection>
	);
}
