// ── Add Nostr modal ──────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { Checkbox } from "../../../components/ui/Checkbox";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddNostr } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	ChoiceField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	SecretField,
} from "../ChannelFields";

const DEFAULT_RELAYS = "wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol";

export function AddNostrModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const secretKeyDraft = useSignal("");
	const relaysDraft = useSignal(DEFAULT_RELAYS);
	const groupsDraft = useSignal("");
	const groupMentionMode = useSignal("mention");
	const groupMessageKind = useSignal("nip29");
	const groupAckReactions = useSignal(true);
	const advancedConfigPatch = useSignal("");

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const secretKey = secretKeyDraft.value.trim();
		if (!accountId) {
			error.value = t("channels:validation.accountRequired");
			return;
		}
		if (!secretKey) {
			error.value = t("channels:validation.secretRequired");
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
		saving.value = true;
		const relays = relaysDraft.value
			.split(",")
			.map((r) => r.trim())
			.filter(Boolean);
		const addConfig: ChannelConfig = {
			secret_key: secretKey,
			relays,
			dm_policy: dmPolicy.value,
			allowed_pubkeys: allowlistItems.value,
		};
		const groups = groupsDraft.value
			.split(",")
			.map((g) => g.trim())
			.filter(Boolean);
		if (groups.length > 0) {
			// NIP-29 group chat (Buzz channels). Left empty keeps DM-only mode.
			// `groups` is both the join list and the allowlist, so there is no
			// separate group policy to send.
			addConfig.groups = groups;
			addConfig.group_mention_mode = groupMentionMode.value;
			addConfig.group_message_kind = groupMessageKind.value;
			addConfig.group_ack_reactions = groupAckReactions.value;
		}
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.Nostr, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddNostr.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				allowlistItems.value = [];
				accountDraft.value = "";
				secretKeyDraft.value = "";
				relaysDraft.value = DEFAULT_RELAYS;
				groupsDraft.value = "";
				groupMentionMode.value = "mention";
				groupMessageKind.value = "nip29";
				groupAckReactions.value = true;
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.connectChannelFailed");
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddNostr.value}
			onClose={() => {
				showAddNostr.value = false;
			}}
			title={t("channels:nostr.connect")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:nostr.connect")}
			busy={saving.value}
			error={error.value}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:nostr.guideTitle")}>
				<GuideSteps
					steps={[
						t("channels:nostr.step1"),
						t("channels:nostr.step2"),
						t("channels:nostr.step3"),
						t("channels:nostr.step4"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Nostr} />
			<DraftField
				label={t("channels:form.accountId")}
				data-field="accountId"
				placeholder={t("channels:nostr.accountIdPlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:nostr.secretKey")}
				data-field="credential"
				name="nostr_secret_key"
				placeholder={t("channels:nostr.secretKeyPlaceholder")}
				draft={secretKeyDraft}
			/>
			<DraftField
				label={t("channels:nostr.relays")}
				data-field="relays"
				mono
				placeholder="wss://relay.damus.io, wss://nos.lol"
				draft={relaysDraft}
			/>
			<DmPolicyField policy={dmPolicy} />
			<ChannelModelField model={addModel} account={addAccount} />
			<AllowlistField label={t("channels:nostr.allowedKeysShort")} items={allowlistItems} />
			<DraftField
				label={t("channels:nostr.groups")}
				hint={t("channels:nostr.groupsHint")}
				data-field="groups"
				placeholder="buzz-general, buzz-dev"
				draft={groupsDraft}
			/>
			<MentionModeField
				policy={groupMentionMode}
				field="groupMentionMode"
				mention={t("channels:nostr.mentionOnly")}
				none={t("channels:nostr.neverRespond")}
			/>
			<ChoiceField
				label={t("channels:nostr.messageKind")}
				hint={t("channels:nostr.kindHint")}
				data-field="groupMessageKind"
				choice={groupMessageKind}
				options={[
					{ value: "nip29", label: t("channels:nostr.kindStandard") },
					{ value: "buzz_v2", label: t("channels:nostr.kindBuzz") },
				]}
			/>
			<Checkbox
				label={t("channels:nostr.ackReactions")}
				data-field="groupAckReactions"
				checked={groupAckReactions.value}
				onChange={(checked) => {
					groupAckReactions.value = checked;
				}}
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
