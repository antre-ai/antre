// ── Compaction model and instructions of one agent ──────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { compactionModelOptions, modelLabel } from "../../components/compaction-model-options";
import { SelectField, TextAreaField } from "../../components/forms";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { connected } from "../../signals";

export interface AgentCompaction {
	model: string;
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
				className=""
				label={t("settings:compaction.model")}
				value={value.model}
				onChange={(model) => onChange({ ...value, model })}
				options={compactionModelOptions(t("agents:page.compactionInherited", { model: inheritedModel }), value.model)}
				help={t("agents:page.compactionModelHelp")}
				disabled={disabled}
			/>
			<TextAreaField
				id="agentCompactionInstructions"
				className=""
				label={t("agents:page.compactionInstructions")}
				value={value.instructions}
				onInput={(instructions) => onChange({ ...value, instructions })}
				rows={2}
				placeholder={inherited.instructions || t("settings:compaction.instructionsPlaceholder")}
				help={t("agents:page.compactionInstructionsHelp")}
				disabled={disabled}
			/>
		</>
	);
}
