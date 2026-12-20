// ── Add Nostr modal ──────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { Checkbox } from "../../../components/ui/Checkbox";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, finishDialog } from "../../ChannelsPage";
import { GuideSteps } from "../ChannelDialog";
import {
	ChannelModelField,
	ChoiceField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	SecretField,
	SenderAllowlistField,
} from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { entriesOf, required, useChannelForm } from "../channel-form";

const DEFAULT_RELAYS = "wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol";

export function AddNostrModal(): VNode {
	const form = useChannelForm(ChannelType.Nostr);
	const dmPolicy = useSignal("allowlist");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const secretKeyDraft = useSignal("");
	const relaysDraft = useSignal(DEFAULT_RELAYS);
	const groupsDraft = useSignal("");
	const groupMentionMode = useSignal("mention");
	const groupMessageKind = useSignal("nip29");
	const groupAckReactions = useSignal(true);

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const wrong = {
			accountId: required(accountId, t("channels:form.accountIdRequired")),
			credential: required(secretKeyDraft.value, t("channels:nostr.secretKeyRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			secret_key: secretKeyDraft.value.trim(),
			relays: entriesOf(relaysDraft.value, ","),
			dm_policy: dmPolicy.value,
			allowed_pubkeys: allowlistItems.value,
		};
		const groups = entriesOf(groupsDraft.value, ",");
		if (groups.length > 0) {
			// NIP-29 group chat (Buzz channels). Left empty keeps DM-only mode.
			// `groups` is both the join list and the allowlist, so there is no
			// separate group policy to send.
			config.groups = groups;
			config.group_mention_mode = groupMentionMode.value;
			config.group_message_kind = groupMessageKind.value;
			config.group_ack_reactions = groupAckReactions.value;
		}
		void form.connect(accountId, config).then((connected) => {
			if (connected) finishDialog(ChannelType.Nostr);
		});
	}

	return (
		<ConnectDialog type={ChannelType.Nostr} title={t("channels:nostr.connect")} form={form} onSubmit={onSubmit}>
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
				required
				placeholder={t("channels:nostr.accountIdPlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:nostr.secretKey")}
				data-field="credential"
				required
				name="nostr_secret_key"
				hint={t("channels:nostr.secretKeyHint")}
				placeholder="nsec1..."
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
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={ChannelType.Nostr} items={allowlistItems} />
			<DraftField
				label={t("channels:nostr.groups")}
				hint={t("channels:nostr.groupsHint")}
				data-field="groups"
				placeholder="buzz-general, buzz-dev"
				draft={groupsDraft}
			/>
			<MentionModeField type={ChannelType.Nostr} policy={groupMentionMode} field="groupMentionMode" />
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
		</ConnectDialog>
	);
}
