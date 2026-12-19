// ── Compaction settings card (Memory tab) ─────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { compactionModelOptions } from "../../components/compaction-model-options";
import { Actions } from "../../components/ui/Card";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { connected } from "../../signals";
import { keepAccount } from "../../stores/account-store";
import { refusalText } from "./_shared";

interface CompactionSettingsPayload {
	model: string | null;
	/** Slug of the model's account; absent is Automatic. */
	account?: string | null;
	instructions: string | null;
	maxContextTokens: number;
}

export function CompactionSettings(): VNode {
	const [model, setModel] = useState("");
	const [account, setAccount] = useState("");
	const [instructions, setInstructions] = useState("");
	const [ceiling, setCeiling] = useState("");
	const [ceilingError, setCeilingError] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const save = useSaveState();

	const isConnected = connected.value;
	useEffect(() => {
		if (!isConnected || loaded) return;
		sendRpc<CompactionSettingsPayload>("memory.compaction.get", {}).then((res) => {
			if (!(res?.ok && res.payload)) return;
			setModel(res.payload.model || "");
			setAccount(res.payload.account || "");
			setInstructions(res.payload.instructions || "");
			setCeiling(String(res.payload.maxContextTokens));
			setLoaded(true);
		});
	}, [isConnected, loaded]);

	const options = compactionModelOptions(t("settings:compaction.sessionModel"), model);

	const onSubmit = (e: Event): void => {
		e.preventDefault();
		const tokens = Number(ceiling);
		save.setError(null);
		if (!Number.isInteger(tokens) || tokens < 0) {
			setCeilingError(t("settings:compaction.invalidCeiling"));
			return;
		}
		setCeilingError(null);
		save.setSaving(true);
		sendRpc("memory.compaction.update", { model, account, instructions, maxContextTokens: tokens }).then((res) => {
			save.setSaving(false);
			if (res?.ok) save.flashSaved();
			else save.setError(refusalText(res, t("settings:compaction.saveFailed")));
		});
	};

	return (
		<Section
			title={t("settings:compaction.title")}
			hint={t("settings:compaction.description")}
			data-testid="compaction-settings"
		>
			<form className="flex min-w-0 flex-col gap-4" onSubmit={onSubmit}>
				<SelectField
					id="compactionModel"
					label={t("settings:compaction.model")}
					value={model}
					onChange={(next) => {
						setModel(next);
						setAccount(keepAccount(model, next, account));
					}}
					options={options}
					hint={t("settings:compaction.modelHelp")}
					disabled={!loaded}
				/>
				<AccountSelect
					id="compactionAccount"
					model={model}
					value={account}
					onChange={setAccount}
					valueKind="slug"
					disabled={!loaded}
				/>
				<TextAreaField
					id="compactionInstructions"
					label={t("settings:compaction.instructions")}
					value={instructions}
					onInput={setInstructions}
					rows={3}
					placeholder={t("settings:compaction.instructionsPlaceholder")}
					hint={t("settings:compaction.instructionsHelp")}
					disabled={!loaded}
				/>
				<TextField
					id="compactionCeiling"
					label={t("settings:compaction.ceiling")}
					type="number"
					value={ceiling}
					onInput={setCeiling}
					hint={t("settings:compaction.ceilingHelp")}
					error={ceilingError}
					disabled={!loaded}
				/>
				<Actions>
					<SaveButton
						saving={save.saving}
						saved={save.saved}
						type="submit"
						disabled={!loaded}
						label={t("settings:compaction.save")}
					/>
					<FormMessage error={save.error} />
				</Actions>
			</form>
		</Section>
	);
}
