// ── Model, or ACP agent, of the session ──────────────────────

import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { Combobox } from "../../../components/ui/Combobox";
import { isPhone } from "../../../components/ui/viewport";
import { useTranslation } from "../../../i18n";
import {
	modelChoiceBlocked,
	modelDisplayLabel,
	modelPickerOpen,
	modelTitle,
	selectableAcpAgents,
} from "../../../models";
import { findAgent, sessionAgentIdentity } from "../../../stores/external-agents-store";
import { modelStore } from "../../../stores/model-store";
import { sessionStore } from "../../../stores/session-store";
import {
	agentValue,
	loadProviderNames,
	modelChoices,
	noModelStatus,
	pickModelOrAgent,
	rememberFolding,
} from "./model-choices";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

interface Current {
	/** Nothing can answer yet: the control asks for a choice. */
	missing?: boolean;
	/** The option in use. */
	value: string;
	text: string;
	title: string;
}

/** What answers in the active session, also when the list does not hold it. */
export function currentChoice(t: Translate): Current {
	const session = sessionStore.activeSession.value;
	// Session fields are plain: this is what draws again when one changes.
	void session?.dataVersion.value;
	const kind = session?.external_agent_kind;
	if (session && kind) {
		const agent = findAgent(sessionAgentIdentity(session));
		const name = agent?.name || kind;
		const value = agentValue({ kind, agentId: session.external_agent_id });
		return agent?.installed === false
			? {
					value,
					text: t("modelSelector.unavailable", { name }),
					title: t("modelSelector.agentUnavailable", { name }),
				}
			: { value, text: name, title: t("modelSelector.usingAgent", { name }) };
	}
	const id = modelStore.selectedModelId.value;
	const models = modelStore.models.value;
	const model = modelStore.selectedModel.value ?? (id ? undefined : models[0]);
	if (model) return { value: model.id, text: modelDisplayLabel(model), title: modelTitle(model) };
	if (models.length > 0) return { value: id, text: id, title: id };
	if (selectableAcpAgents().length > 0) {
		return { value: "", text: t("modelSelector.acpAgent"), title: t("modelSelector.selectAcpAgent") };
	}
	return modelStore.loaded.value
		? { value: "", text: t("modelSelector.noModel"), title: t("modelSelector.noModelHint"), missing: true }
		: { value: "", text: t("modelSelector.loading"), title: "" };
}

export function ModelPicker(): VNode {
	const { t } = useTranslation("chat");
	const { options, groups } = modelChoices();
	const current = currentChoice(t);
	const listed = options.find((option) => option.value === current.value);
	// On phones the sheet of `ComposerSettings` opens instead.
	const open = modelPickerOpen.value && !isPhone();
	useEffect(() => {
		if (open) loadProviderNames();
	}, [open]);
	// The chip of a picker takes a tooltip, which its type does not say.
	const tip = { title: current.title };
	return (
		<Combobox
			id="modelComboBtn"
			chip={current.missing ? "todo" : "default"}
			className="composer-model"
			aria-label={t("modelSelector.selectModelOrAgent")}
			{...tip}
			value={listed?.label === current.text ? current.value : ""}
			placeholder={current.text}
			options={options}
			groups={groups}
			onFold={rememberFolding}
			status={noModelStatus()}
			search={t("modelSelector.search")}
			disabledReason={modelChoiceBlocked() || undefined}
			open={open}
			onOpenChange={(next) => {
				modelPickerOpen.value = next;
			}}
			onChange={pickModelOrAgent}
		/>
	);
}
