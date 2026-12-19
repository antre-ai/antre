// ── Compaction model and instructions of one agent ──────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { compactionModelOptions, modelLabel } from "../../components/compaction-model-options";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { connected } from "../../signals";
import { keepAccount } from "../../stores/account-store";

export interface AgentCompaction {
	model: string;
	/** Slug of the model's account; empty is Automatic. */
	account: string;
	instructions: string;
}

interface InheritedCompaction {
	effectiveModel?: string | null;
	instructions?: string | null;
}

interface AgentCompactionFieldsProps {
	value: AgentCompaction;
	onChange: (value: AgentCompaction) => void;
	disabled?: boolean;
}

export function AgentCompactionFields({ value, onChange, disabled }: AgentCompactionFieldsProps): VNode {
	const [inherited, setInherited] = useState<InheritedCompaction>({});
	const isConnected = connected.value;

	useEffect(() => {
		if (!isConnected) return;
		sendRpc<InheritedCompaction>("memory.compaction.get", {}).then((res) => {
			if (res?.ok && res.payload) setInherited(res.payload);
		});
	}, [isConnected]);

	const inheritedModel = inherited.effectiveModel
		? modelLabel(inherited.effectiveModel)
		: t("settings:compaction.sessionModel");

	return (
		<>
			<SelectField
				id="agentCompactionModel"
				label={t("settings:compaction.model")}
				value={value.model}
				onChange={(model) => onChange({ ...value, model, account: keepAccount(value.model, model, value.account) })}
				options={compactionModelOptions(t("agents:page.compactionInherited", { model: inheritedModel }), value.model)}
				hint={t("agents:page.compactionModelHelp")}
				disabled={disabled}
			/>
			<AccountSelect
				id="agentCompactionAccount"
				label={t("agents:page.compactionAccount")}
				model={value.model}
				value={value.account}
				onChange={(account) => onChange({ ...value, account })}
				valueKind="slug"
				disabled={disabled}
			/>
			<TextAreaField
				id="agentCompactionInstructions"
				label={t("agents:page.compactionInstructions")}
				value={value.instructions}
				onInput={(instructions) => onChange({ ...value, instructions })}
				rows={2}
				placeholder={inherited.instructions || t("settings:compaction.instructionsPlaceholder")}
				hint={t("agents:page.compactionInstructionsHelp")}
				disabled={disabled}
			/>
		</>
	);
}
