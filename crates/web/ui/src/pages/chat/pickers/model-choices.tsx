// ── What the model picker lists ──────────────────────────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import type { ComboboxOption, OptionGroup } from "../../../components/ui/Combobox";
import { Icon } from "../../../components/ui/Icon";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { formatDate } from "../../../format";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { COLLAPSE_AT, groupModels, type ModelGroup } from "../../../model-groups";
import {
	bindAcpAgent,
	modelContextLabel,
	modelDisplayLabel,
	modelPickerOpen,
	modelSecondaryLine,
	selectableAcpAgents,
	selectModel,
} from "../../../models";
import { localizeProviderNames } from "../../../providers/names";
import { navigate } from "../../../router";
import { settingsPath } from "../../../routes";
import { modelStore, REASONING_SEP } from "../../../stores/model-store";
import type { ExternalAgentInfo, ModelInfo } from "../../../types";

interface AvailableProvider {
	name: string;
	displayName?: string;
}

const providers = signal<AvailableProvider[]>([]);
let providersRequested = false;

/** Until `providers.available` answers, groups are called by the id of their provider. */
export function loadProviderNames(): void {
	if (providersRequested) return;
	providersRequested = true;
	void sendRpc<AvailableProvider[]>("providers.available", {}).then((res) => {
		if (res?.ok && Array.isArray(res.payload)) providers.value = res.payload;
		else providersRequested = false;
	});
}

/** The words "acp agent" are in the value for the search, which then finds agents by them in every language. */
export function agentValue(agent: { kind: string; agentId?: string | null }): string {
	return `acp-agent:${agent.kind}:${agent.agentId ?? ""}`;
}

function providerNames(): Map<string, string | undefined> {
	return new Map(localizeProviderNames(providers.value).map((each) => [each.name, each.displayName]));
}

/** What the user folded or opened, by provider: the name of its group changes when `providers.available` answers. */
const folding = new Map<string, boolean>();

export function rememberFolding(group: string, folded: boolean): void {
	const named = [...providerNames()].find(([, name]) => name === group);
	folding.set(named?.[0] ?? group, folded);
}

function ModelBadges({ model }: { model: ModelInfo }): VNode {
	const context = modelContextLabel(model);
	// A day, without a time: the zone of the reader must not move it.
	const retires = formatDate(model.catalog?.retiresAt, { dateStyle: "medium", timeZone: "UTC" });
	return (
		<>
			{model.preferred ? <Mark icon="star-filled" label={t("providers:page.preferredMark")} /> : null}
			{model.supportsReasoning ? <Mark icon="brain" label={t("chat:modelSelector.supportsReasoning")} /> : null}
			{model.catalog?.deprecated ? (
				<Badge tone="warn" size="sm" title={retires ? t("common:labels.retiresOn", { date: retires }) : undefined}>
					{t("common:labels.deprecated")}
				</Badge>
			) : null}
			{model.unsupported ? (
				<Badge tone="error" size="sm" title={model.unsupportedReason || undefined}>
					{t("common:labels.unsupported")}
				</Badge>
			) : null}
			{context ? (
				<span className="text-xs tabular-nums text-ink-muted" {...tipAttributes(context.title, context.text)}>
					{context.text}
				</span>
			) : null}
		</>
	);
}

interface MarkProps {
	icon: "star-filled" | "brain";
	label: string;
}

function Mark({ icon, label }: MarkProps): VNode {
	return (
		<span className="flex text-ink-muted" role="img" aria-label={label} {...tipAttributes(label, label)}>
			<Icon name={icon} size="sm" />
		</span>
	);
}

function modelOption(model: ModelInfo, group: string, provider?: string): ComboboxOption {
	return {
		value: model.id,
		label: modelDisplayLabel(model),
		description: modelSecondaryLine(model) ?? undefined,
		badges: <ModelBadges model={model} />,
		meta: provider,
		group,
	};
}

function agentOption(agent: ExternalAgentInfo): ComboboxOption {
	return { value: agentValue(agent), label: agent.name, meta: t("chat:modelSelector.acpAgent") };
}

function groupStatus({ models, unavailable }: ModelGroup): string {
	const count = t("chat:modelSelector.providerModels", { count: models.length });
	if (unavailable === 0) return count;
	return `${count} · ${t("chat:modelSelector.providerUnavailable", { count: unavailable })}`;
}

export interface ModelChoices {
	options: ComboboxOption[];
	groups: OptionGroup[];
}

/** ACP agents, then the starred models, then those of each provider. */
export function modelChoices(): ModelChoices {
	const names = providerNames();
	const nameOf = (provider: string): string => names.get(provider) || provider || t("chat:modelSelector.otherProvider");
	// The effort has its own picker.
	const { starred, groups } = groupModels(modelStore.models.value, (model) => model.id.includes(REASONING_SEP));
	return {
		options: [
			...selectableAcpAgents().map(agentOption),
			...starred.map((model) => modelOption(model, t("chat:modelSelector.starred"), nameOf(model.provider))),
			...groups.flatMap((group) => group.models.map((model) => modelOption(model, nameOf(group.provider)))),
		],
		groups: groups.map((group) => {
			const name = nameOf(group.provider);
			return {
				name,
				status: groupStatus(group),
				folded: group.models.length > COLLAPSE_AT ? (folding.get(group.provider || name) ?? "auto") : undefined,
			};
		}),
	};
}

/** What the list says when it has nothing to choose from. */
export function noModelStatus(): VNode | string | undefined {
	if (modelStore.models.value.length > 0 || selectableAcpAgents().length > 0) return;
	if (!modelStore.loaded.value) return t("chat:modelSelector.loading");
	return (
		<span className="flex flex-col items-center gap-2">
			{t("chat:modelSelector.noModel")}
			<Button
				size="sm"
				onClick={() => {
					modelPickerOpen.value = false;
					navigate(settingsPath("providers"));
				}}
			>
				{t("chat:modelSelector.addProvider")}
			</Button>
		</span>
	);
}

export function pickModelOrAgent(value: string): void {
	const agent = selectableAcpAgents().find((each) => agentValue(each) === value);
	if (agent) {
		void bindAcpAgent(agent);
		return;
	}
	const model = modelStore.getById(value);
	if (model) selectModel(model);
}
