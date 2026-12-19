// ── Shared channel form components ────────────────────────────

import type { Signal } from "@preact/signals";
import { createContext, type VNode } from "preact";
import { useContext } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { Disclosure } from "../../components/ui/Disclosure";
import type { FormErrors } from "../../components/ui/form-errors";
import { TextField, type TextFieldProps } from "../../components/ui/Input";
import { SelectField, type SelectFieldProps, type SelectOption } from "../../components/ui/Select";
import { TagField, type TagFieldProps } from "../../components/ui/TagInput";
import { TextAreaField } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import { models as modelsSig } from "../../stores/model-store";
import { ChannelType } from "../../types";
import type { ChannelConfig } from "../ChannelsPage";
import { ADVANCED_FIELD, type ChannelForm } from "./channel-form";

// ── Fields that write in a signal ────────────────────────────

/** Why the form was refused, for the field at fault. */
export const FormErrorsContext = createContext<FormErrors | null>(null);

interface DraftFieldProps extends Omit<TextFieldProps, "value" | "onInput" | "error" | "name"> {
	draft: Signal<string>;
	/** After the draft changed. */
	onEdit?: () => void;
	name?: string;
	/** Names the field when the form is refused because of it; `name` by default. */
	"data-field"?: string;
}

export function DraftField({ draft, onEdit, ...field }: DraftFieldProps): VNode {
	const name = field["data-field"] ?? field.name;
	const errors = useContext(FormErrorsContext);
	return (
		<TextField
			{...field}
			{...(name ? errors?.field(name) : undefined)}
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
	/** An entry of the right kind, shown while the list is empty. */
	example?: string;
	/** For ids that start with an @, such as those of Matrix. */
	preserveAt?: boolean;
}

export function AllowlistField({
	items,
	example,
	preserveAt,
	placeholder = example && t("channels:form.example", { value: example }),
	hint,
	...field
}: AllowlistFieldProps): VNode {
	const enterAdds = t("channels:form.enterAdds");
	return (
		<TagField
			{...field}
			hint={
				hint ? (
					<>
						{hint} {enterAdds}
					</>
				) : (
					enterAdds
				)
			}
			values={items.value}
			onChange={(values) => {
				items.value = values;
			}}
			normalize={preserveAt ? undefined : (name) => name.replace(/^@/, "")}
			placeholder={items.value.length === 0 ? placeholder : undefined}
		/>
	);
}

/** What a service calls the people who write, as the server compares it with the list. */
const SENDER_EXAMPLES: Record<string, string> = {
	[ChannelType.Telegram]: "alice",
	[ChannelType.Discord]: "alice",
	[ChannelType.MsTeams]: "00000000-0000-0000-0000-000000000001",
	[ChannelType.Slack]: "U0123456789",
	[ChannelType.Matrix]: "@alice:matrix.org",
	[ChannelType.WhatsApp]: "15551234567",
	[ChannelType.Nostr]: "npub1\u2026",
	[ChannelType.Signal]: "+15551234567",
};

function senderListLabel(type: string): string {
	if (type === ChannelType.Matrix) return t("channels:matrix.dmAllowlist");
	if (type === ChannelType.Nostr) return t("channels:nostr.allowedKeysShort");
	return t("channels:form.dmAllowlistLabel");
}

interface SenderAllowlistFieldProps {
	type: string;
	items: Signal<string[]>;
}

/** Who may write to the bot in private. */
export function SenderAllowlistField({ type, items }: SenderAllowlistFieldProps): VNode {
	return (
		<AllowlistField
			label={senderListLabel(type)}
			items={items}
			example={SENDER_EXAMPLES[type]}
			preserveAt={type === ChannelType.Matrix}
		/>
	);
}

// ── Policies ─────────────────────────────────────────────────

interface PolicyFieldProps {
	policy: Signal<string>;
	/** Says which policy is recommended. */
	recommended?: boolean;
}

/** The same three answers for every list of who may write: only the names of the first two change. */
function policyOptions(allowed: string, open: string): SelectOption[] {
	return [
		{ value: "allowlist", label: allowed },
		{ value: "open", label: open },
		{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
	];
}

export function DmPolicyField({ policy, recommended }: PolicyFieldProps): VNode {
	return (
		<ChoiceField
			label={t("channels:form.dmPolicyLabel")}
			data-field="dmPolicy"
			choice={policy}
			options={policyOptions(
				t(recommended ? "channels:form.dmAllowlistRecommended" : "channels:form.dmPolicyAllowlist"),
				t("channels:form.dmPolicyOpen"),
			)}
		/>
	);
}

/** Where several people talk: a group, a Matrix room or a Slack channel. */
type Place = "group" | "room" | "channel";

function placeOf(type: string): Place {
	if (type === ChannelType.Matrix) return "room";
	if (type === ChannelType.Slack) return "channel";
	return "group";
}

interface PlacePolicyTexts {
	field: string;
	label: string;
	allowed: string;
	/** `allowed`, said to be the recommended answer. */
	recommended?: string;
	open: string;
}

const PLACE_POLICIES: Record<Place, PlacePolicyTexts> = {
	group: {
		field: "groupPolicy",
		label: "channels:signal.groupPolicy",
		allowed: "channels:signal.groupAllowlistOnly",
		open: "channels:signal.groupOpen",
	},
	room: {
		field: "roomPolicy",
		label: "channels:matrix.roomPolicy",
		allowed: "channels:matrix.roomAllowlistShort",
		recommended: "channels:matrix.roomAllowlistOnly",
		open: "channels:matrix.roomOpen",
	},
	channel: {
		field: "groupPolicy",
		label: "channels:slack.groupPolicy",
		allowed: "channels:slack.groupAllowlistOnly",
		open: "channels:slack.groupOpen",
	},
};

interface PlacePolicyFieldProps extends PolicyFieldProps {
	type: string;
}

export function PlacePolicyField({ policy, type, recommended }: PlacePolicyFieldProps): VNode {
	const place = PLACE_POLICIES[placeOf(type)];
	const allowed = (recommended && place.recommended) || place.allowed;
	return (
		<ChoiceField
			label={t(place.label)}
			data-field={place.field}
			choice={policy}
			options={policyOptions(t(allowed), t(place.open))}
		/>
	);
}

const MENTION_TEXTS: Record<Place, { label: string; none: string }> = {
	group: { label: "channels:form.mentionModeLabel", none: "channels:form.mentionModeNone" },
	room: { label: "channels:matrix.mentionMode", none: "channels:form.mentionModeNoneRooms" },
	channel: { label: "channels:slack.mentionMode", none: "channels:form.mentionModeNoneChannels" },
};

interface MentionModeFieldProps extends PolicyFieldProps {
	type: string;
	field?: string;
}

/** When the bot answers where several people talk. */
export function MentionModeField({ policy, type, field = "mentionMode" }: MentionModeFieldProps): VNode {
	const { label, none } = MENTION_TEXTS[placeOf(type)];
	return (
		<ChoiceField
			label={t(label)}
			data-field={field}
			choice={policy}
			options={[
				{ value: "mention", label: t("channels:form.mentionModeMention") },
				{ value: "always", label: t("channels:form.mentionModeAlways") },
				{ value: "none", label: t(none) },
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

// ── Advanced config patch field ──────────────────────────────

interface AdvancedConfigPatchFieldProps {
	patch: Signal<string>;
	currentConfig?: ChannelConfig | null;
}

export function AdvancedConfigPatchField({ patch, currentConfig = null }: AdvancedConfigPatchFieldProps): VNode {
	const errors = useContext(FormErrorsContext);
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
				{...errors?.field(ADVANCED_FIELD)}
				data-field={ADVANCED_FIELD}
				name="channel_advanced_config"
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
	type: string;
	dmPolicy: Signal<string>;
	mentionMode: Signal<string>;
	form: ChannelForm;
	allowlistItems: Signal<string[]>;
}

export function SharedChannelFields({
	type,
	dmPolicy,
	mentionMode,
	form,
	allowlistItems,
}: SharedChannelFieldsProps): VNode {
	return (
		<>
			<DmPolicyField policy={dmPolicy} />
			<MentionModeField type={type} policy={mentionMode} />
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={type} items={allowlistItems} />
		</>
	);
}
