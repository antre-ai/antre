// ── Compaction settings card (Memory tab) ─────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { compactionModelOptions } from "../../components/compaction-model-options";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Disclosure } from "../../components/ui/Disclosure";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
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
	const [loadError, setLoadError] = useState<string | null>(null);
	const save = useSaveState(t("settings:compaction.title"));

	const isConnected = connected.value;

	async function load(): Promise<void> {
		setLoadError(null);
		const res = await sendRpc<CompactionSettingsPayload>("memory.compaction.get", {});
		if (!(res?.ok && res.payload)) {
			// A read that ends with the connection is made again by the next one.
			if (connected.value) setLoadError(refusalText(res, t("settings:compaction.loadFailed")));
			return;
		}
		setModel(res.payload.model || "");
		setAccount(res.payload.account || "");
		setInstructions(res.payload.instructions || "");
		setCeiling(String(res.payload.maxContextTokens));
		setLoaded(true);
	}

	useEffect(() => {
		if (isConnected && !loaded) void load();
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
			{loadError ? (
				<Notice
					tone="error"
					actions={
						<Button size="sm" onClick={() => void load()}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{loadError}
				</Notice>
			) : (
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
					<Disclosure label={t("settings:technicalDetails")}>
						<p className="text-body">
							<RichText text={t("settings:compaction.details")} />
						</p>
					</Disclosure>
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
			)}
		</Section>
	);
}
