// ── Shared channel form components ────────────────────────────

import type { Signal } from "@preact/signals";
import type { VNode } from "preact";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { Disclosure } from "../../components/ui/Disclosure";
import { TextField, type TextFieldProps } from "../../components/ui/Input";
import { SelectField, type SelectFieldProps, type SelectOption } from "../../components/ui/Select";
import { TagField, type TagFieldProps } from "../../components/ui/TagInput";
import { TextAreaField } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import { models as modelsSig } from "../../stores/model-store";
import type { ChannelConfig } from "../ChannelsPage";

// ── Fields that write in a signal ────────────────────────────

interface DraftFieldProps extends Omit<TextFieldProps, "value" | "onInput"> {
	draft: Signal<string>;
	/** After the draft changed. */
	onEdit?: () => void;
}

export function DraftField({ draft, onEdit, ...field }: DraftFieldProps): VNode {
	return (
		<TextField
			{...field}
			value={draft.value}
			onInput={(value) => {
				draft.value = value;
				onEdit?.();
			}}
		/>
	);
}

/** A token, a password or a key. Browsers offer their saved passwords in a field that does not say "new". */
export function SecretField(props: DraftFieldProps): VNode {
	return <DraftField mono autoComplete="new-password" autoCorrect="off" {...props} type="password" />;
}

interface ChoiceFieldProps extends Omit<SelectFieldProps, "value" | "onChange"> {
	choice: Signal<string>;
}

export function ChoiceField({ choice, ...field }: ChoiceFieldProps): VNode {
	return (
		<SelectField
			{...field}
			value={choice.value}
			onChange={(value) => {
				choice.value = value;
			}}
		/>
	);
}

interface AllowlistFieldProps extends Omit<TagFieldProps, "values" | "onChange" | "normalize"> {
	items: Signal<string[]>;
	/** For ids that start with an @, such as those of Matrix. */
	preserveAt?: boolean;
}

export function AllowlistField({ items, preserveAt, placeholder, ...field }: AllowlistFieldProps): VNode {
	return (
		<TagField
			{...field}
			values={items.value}
			onChange={(values) => {
				items.value = values;
			}}
			normalize={preserveAt ? undefined : (name) => name.replace(/^@/, "")}
			placeholder={items.value.length === 0 ? (placeholder ?? t("channels:allowlistPlaceholder")) : undefined}
		/>
	);
}

// ── Policies ─────────────────────────────────────────────────

interface PolicyFieldProps {
	policy: Signal<string>;
}

interface DmPolicyFieldProps extends PolicyFieldProps {
	/** For a channel whose owner is the bot, where anyone may write by default. */
	openFirst?: boolean;
}

export function DmPolicyField({ policy, openFirst }: DmPolicyFieldProps): VNode {
	const open: SelectOption = { value: "open", label: t("channels:form.dmPolicyOpen") };
	const allowlist: SelectOption = { value: "allowlist", label: t("channels:form.dmPolicyAllowlist") };
	return (
		<ChoiceField
			label={t("channels:form.dmPolicyLabel")}
			data-field="dmPolicy"
			choice={policy}
			options={[
				...(openFirst ? [open, allowlist] : [allowlist, open]),
				{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
			]}
		/>
	);
}

interface MentionModeFieldProps extends PolicyFieldProps {
	/** The words of a service that does not speak of groups or of @mentions. */
	label?: string;
	mention?: string;
	none?: string;
	field?: string;
}

export function MentionModeField({
	policy,
	label = t("channels:form.mentionModeLabel"),
	mention = t("channels:form.mentionModeMention"),
	none = t("channels:form.mentionModeNone"),
	field = "mentionMode",
}: MentionModeFieldProps): VNode {
	return (
		<ChoiceField
			label={label}
			data-field={field}
			choice={policy}
			options={[
				{ value: "mention", label: mention },
				{ value: "always", label: t("channels:form.mentionModeAlways") },
				{ value: "none", label: none },
			]}
		/>
	);
}

// ── Model ────────────────────────────────────────────────────

interface ChannelModelFieldProps {
	model: Signal<string>;
	account: Signal<string>;
}

export function ChannelModelField({ model, account }: ChannelModelFieldProps): VNode {
	return (
		<ModelAccountSelect
			label={t("channels:form.defaultModelLabel")}
			models={modelsSig.value}
			model={model.value}
			account={account.value}
			onChange={(nextModel, nextAccount) => {
				model.value = nextModel;
				account.value = nextAccount;
			}}
			accountFieldId="channelAccount"
		/>
	);
}

/** Write the chosen model, its provider and its account into a channel's settings. */
export function applyModelToConfig(config: ChannelConfig, model: string, account: string): void {
	if (!model) return;
	config.model = model;
	const found = modelsSig.value.find((entry) => entry.id === model);
	if (found?.provider) config.model_provider = found.provider;
	if (account) config.account_id = account;
}

// ── Advanced config patch field ──────────────────────────────

interface AdvancedConfigPatchFieldProps {
	patch: Signal<string>;
	currentConfig?: ChannelConfig | null;
}

export function AdvancedConfigPatchField({ patch, currentConfig = null }: AdvancedConfigPatchFieldProps): VNode {
	return (
		<Disclosure label={t("channels:form.advancedTitle")}>
			<p className="text-xs text-ink-muted">{t("channels:form.advancedHint")}</p>
			{currentConfig && (
				<TextAreaField
					label={t("channels:form.storedConfig")}
					mono
					rows={8}
					readOnly
					value={prettyConfigJson(currentConfig)}
				/>
			)}
			<TextAreaField
				label={t("channels:form.advancedLabel")}
				data-field="advancedConfigPatch"
				mono
				rows={6}
				value={patch.value}
				onInput={(value) => {
					patch.value = value;
				}}
				placeholder='{"reply_to_message": true}'
			/>
		</Disclosure>
	);
}

function prettyConfigJson(value: unknown): string {
	try {
		return JSON.stringify(value || {}, null, 2);
	} catch (_error) {
		return "{}";
	}
}

// ── Shared form fields ───────────────────────────────────────

interface SharedChannelFieldsProps {
	dmPolicy: Signal<string>;
	mentionMode: Signal<string>;
	addModel: Signal<string>;
	addAccount: Signal<string>;
	allowlistItems: Signal<string[]>;
}

export function SharedChannelFields({
	dmPolicy,
	mentionMode,
	addModel,
	addAccount,
	allowlistItems,
}: SharedChannelFieldsProps): VNode {
	return (
		<>
			<DmPolicyField policy={dmPolicy} />
			<MentionModeField policy={mentionMode} />
			<ChannelModelField model={addModel} account={addAccount} />
			<AllowlistField label={t("channels:form.dmAllowlistLabel")} items={allowlistItems} />
		</>
	);
}
