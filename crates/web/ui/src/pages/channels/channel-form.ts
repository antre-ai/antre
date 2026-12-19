// What every form that connects a channel does, on the Channels page and in the first setup.

import { type Signal, useSignal } from "@preact/signals";
import { addChannel, parseChannelConfigPatch } from "../../channel-utils";
import { type FieldErrors, type FormErrors, useFormErrors } from "../../components/ui/form-errors";
import { t } from "../../i18n";
import { reasonOf } from "../../refusal";
import { models as modelsSig } from "../../stores/model-store";
import { ChannelType } from "../../types";
import type { ChannelConfig } from "../ChannelsPage";

/** The advanced settings, as a name for `FormErrors`. */
export const ADVANCED_FIELD = "advancedConfigPatch";

export interface ChannelForm {
	errors: FormErrors;
	saving: Signal<boolean>;
	model: Signal<string>;
	/** Account of the model's provider. */
	account: Signal<string>;
	/** The advanced settings, as they are typed. */
	advanced: Signal<string>;
	/** Shows what is wrong, in the advanced settings too, and says whether all is right. */
	check: (wrong: FieldErrors) => boolean;
	/** `config` with the model and the advanced settings, which win over it. */
	settings: (config: ChannelConfig) => ChannelConfig;
	/** Asks the server for the channel, and says whether it is there. */
	connect: (accountId: string, config: ChannelConfig) => Promise<boolean>;
}

/** The error of a field that must not be empty. */
export function required(value: string, missing: string): string | null {
	return value.trim() ? null : missing;
}

/** The entries of a list that is typed as a text. */
export function entriesOf(text: string, separator = "\n"): string[] {
	return text
		.split(separator)
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** Slack streams its own way only in threads, and without rich blocks. */
export function applyNativeStreaming(config: ChannelConfig): void {
	if (config.stream_mode === "native") Object.assign(config, { thread_replies: true, rich_blocks: false });
}

/** Write the chosen model, its provider and its account into a channel's settings. */
export function applyModelToConfig(config: ChannelConfig, model: string, account: string): void {
	if (!model) return;
	config.model = model;
	const found = modelsSig.value.find((entry) => entry.id === model);
	if (found?.provider) config.model_provider = found.provider;
	if (account) config.account_id = account;
}

export function useChannelForm(type: string): ChannelForm {
	const errors = useFormErrors();
	const saving = useSignal(false);
	const model = useSignal("");
	const account = useSignal("");
	const advanced = useSignal("");

	function settings(config: ChannelConfig): ChannelConfig {
		const full = { ...config };
		applyModelToConfig(full, model.value, account.value);
		const patch = parseChannelConfigPatch(advanced.value);
		if (patch.ok) Object.assign(full, patch.value);
		if (type === ChannelType.Slack) applyNativeStreaming(full);
		return full;
	}

	return {
		errors,
		saving,
		model,
		account,
		advanced,
		settings,
		check: (wrong) => {
			const patch = parseChannelConfigPatch(advanced.value);
			return errors.accept({ ...wrong, [ADVANCED_FIELD]: patch.ok ? null : patch.error });
		},
		connect: async (accountId, config) => {
			saving.value = true;
			const res = await addChannel(type, accountId, settings(config));
			saving.value = false;
			if (!res?.ok) errors.refuse(reasonOf(res?.error, t("channels:form.connectFailed")));
			return !!res?.ok;
		},
	};
}
