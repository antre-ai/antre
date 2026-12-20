// ── Compaction settings card (Memory tab) ─────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AccountSelect } from "../../components/AccountSelect";
import { compactionModelOptions } from "../../components/compaction-model-options";
import { RichText } from "../../components/RichText";
import { Actions } from "../../components/ui/Card";
import { Disclosure } from "../../components/ui/Disclosure";
import { RetryNotice } from "../../components/ui/Failures";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { withReason } from "../../refusal";
import { connected } from "../../signals";
import { keepAccount } from "../../stores/account-store";

interface CompactionSettingsPayload {
	model: string | null;
	/** Slug of the model's account; absent is Automatic. */
	account?: string | null;
	instructions: string | null;
	maxContextTokens: number;
	/** 0 is never. */
	idleMinutes: number;
}

export function CompactionSettings(): VNode {
	const [model, setModel] = useState("");
	const [account, setAccount] = useState("");
	const [instructions, setInstructions] = useState("");
	const [ceiling, setCeiling] = useState("");
	const [idle, setIdle] = useState("");
	const errors = useFormErrors("compaction");
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const save = useSaveState();

	const isConnected = connected.value;

	async function load(): Promise<void> {
		setLoadError(null);
		const res = await sendRpc<CompactionSettingsPayload>("memory.compaction.get", {});
		if (!(res?.ok && res.payload)) {
			// A read that ends with the connection is made again by the next one.
			if (connected.value) setLoadError(withReason(t("settings:compaction.loadFailed"), res?.error));
			return;
		}
		setModel(res.payload.model || "");
		setAccount(res.payload.account || "");
		setInstructions(res.payload.instructions || "");
		setCeiling(String(res.payload.maxContextTokens));
		setIdle(String(res.payload.idleMinutes));
		setLoaded(true);
	}

	useEffect(() => {
		if (isConnected && !loaded) void load();
	}, [isConnected, loaded]);

	const options = compactionModelOptions(t("settings:compaction.sessionModel"), model);

	const onSubmit = (e: Event): void => {
		e.preventDefault();
		const tokens = Number(ceiling);
		const minutes = Number(idle);
		const whole = (value: number): boolean => Number.isInteger(value) && value >= 0;
		const right = errors.accept({
			ceiling: whole(tokens) ? null : t("settings:compaction.invalidCeiling"),
			idle: whole(minutes) ? null : t("settings:compaction.invalidIdle"),
		});
		if (!right) return;
		save.setSaving(true);
		sendRpc("memory.compaction.update", {
			model,
			account,
			instructions,
			maxContextTokens: tokens,
			idleMinutes: minutes,
		}).then((res) => {
			save.setSaving(false);
			if (res?.ok) {
				save.flashSaved();
				return;
			}
			const refused = withReason(t("settings:compaction.saveFailed"), res?.error);
			errors.refuse(refused);
			save.setError(refused);
		});
	};

	return (
		<Section
			title={t("settings:compaction.title")}
			hint={t("settings:compaction.description")}
			data-testid="compaction-settings"
		>
			{loadError ? (
				<RetryNotice onRetry={() => void load()}>{loadError}</RetryNotice>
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
						{...errors.field("ceiling")}
						label={t("settings:compaction.ceiling")}
						type="number"
						value={ceiling}
						onInput={setCeiling}
						hint={t("settings:compaction.ceilingHelp")}
						disabled={!loaded}
					/>
					<TextField
						{...errors.field("idle")}
						label={t("settings:compaction.idle")}
						type="number"
						value={idle}
						onInput={setIdle}
						hint={t("settings:compaction.idleHelp")}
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
						<FormMessage error={errors.refusal} />
					</Actions>
				</form>
			)}
		</Section>
	);
}
