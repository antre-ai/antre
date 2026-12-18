// ── Add Nostr modal ──────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { ModelAccountSelect } from "../../../components/AccountSelect";
import { t } from "../../../i18n";
import { models as modelsSig } from "../../../stores/model-store";
import { targetChecked, targetValue } from "../../../typed-events";
import { ChannelType } from "../../../types";
import { Modal } from "../../../ui";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddNostr } from "../../ChannelsPage";
import { AdvancedConfigPatchField, AllowlistInput, applyModelToConfig } from "../ChannelFields";

export function AddNostrModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const secretKeyDraft = useSignal("");
	const relaysDraft = useSignal("wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol");
	const groupsDraft = useSignal("");
	const groupMentionMode = useSignal("mention");
	const groupMessageKind = useSignal("nip29");
	const groupAckReactions = useSignal(true);
	const advancedConfigPatch = useSignal("");

	function onSubmit(e: Event): void {
		e.preventDefault();
		const form = (e.target as HTMLElement).closest(".channel-form") as HTMLElement;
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
			dm_policy: (form.querySelector("[data-field=dmPolicy]") as HTMLSelectElement).value,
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
				allowlistItems.value = [];
				accountDraft.value = "";
				secretKeyDraft.value = "";
				relaysDraft.value = "wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol";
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
		<Modal
			show={showAddNostr.value}
			onClose={() => {
				showAddNostr.value = false;
			}}
			title={t("channels:nostr.connect")}
		>
			<div className="channel-form">
				<div className="channel-card">
					<div>
						<span className="text-xs font-medium text-[var(--text-strong)]">{t("channels:nostr.guideTitle")}</span>
						<div className="text-xs text-[var(--muted)] channel-help">{t("channels:nostr.step1")}</div>
						<div className="text-xs text-[var(--muted)]">{t("channels:nostr.step2")}</div>
						<div className="text-xs text-[var(--muted)]">{t("channels:nostr.step3")}</div>
						<div className="text-xs text-[var(--muted)]">{t("channels:nostr.step4")}</div>
					</div>
				</div>
				<ConnectionModeHint type={ChannelType.Nostr} />
				<label className="text-xs text-[var(--muted)]">{t("channels:form.accountId")}</label>
				<input
					data-field="accountId"
					type="text"
					placeholder={t("channels:nostr.accountIdPlaceholder")}
					value={accountDraft.value}
					onInput={(e) => {
						accountDraft.value = targetValue(e);
					}}
					className="channel-input"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:nostr.secretKey")}</label>
				<input
					data-field="credential"
					type="password"
					placeholder={t("channels:nostr.secretKeyPlaceholder")}
					className="channel-input"
					value={secretKeyDraft.value}
					onInput={(e) => {
						secretKeyDraft.value = targetValue(e);
					}}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="nostr_secret_key"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:nostr.relays")}</label>
				<input
					data-field="relays"
					type="text"
					placeholder="wss://relay.damus.io, wss://nos.lol"
					value={relaysDraft.value}
					onInput={(e) => {
						relaysDraft.value = targetValue(e);
					}}
					className="channel-input"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.dmPolicyLabel")}</label>
				<select data-field="dmPolicy" className="channel-select">
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.defaultModelLabel")}</label>
				<ModelAccountSelect
					models={modelsSig.value}
					model={addModel.value}
					account={addAccount.value}
					onChange={(model, account) => {
						addModel.value = model;
						addAccount.value = account;
					}}
					accountFieldId="channelAccount"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:nostr.allowedKeysShort")}</label>
				<AllowlistInput
					value={allowlistItems.value}
					onChange={(v) => {
						allowlistItems.value = v;
					}}
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:nostr.groups")}</label>
				<input
					data-field="groups"
					type="text"
					placeholder="buzz-general, buzz-dev"
					value={groupsDraft.value}
					onInput={(e) => {
						groupsDraft.value = targetValue(e);
					}}
					className="channel-input"
				/>
				<div className="text-xs text-[var(--muted)]">{t("channels:nostr.groupsHint")}</div>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.mentionModeLabel")}</label>
				<select
					data-field="groupMentionMode"
					className="channel-select"
					value={groupMentionMode.value}
					onChange={(e) => {
						groupMentionMode.value = targetValue(e);
					}}
				>
					<option value="mention">{t("channels:nostr.mentionOnly")}</option>
					<option value="always">{t("channels:form.mentionModeAlways")}</option>
					<option value="none">{t("channels:nostr.neverRespond")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("channels:nostr.messageKind")}</label>
				<select
					data-field="groupMessageKind"
					className="channel-select"
					value={groupMessageKind.value}
					onChange={(e) => {
						groupMessageKind.value = targetValue(e);
					}}
				>
					<option value="nip29">{t("channels:nostr.kindStandard")}</option>
					<option value="buzz_v2">{t("channels:nostr.kindBuzz")}</option>
				</select>
				<div className="text-xs text-[var(--muted)]">{t("channels:nostr.kindHint")}</div>
				<label className="flex items-center gap-2 text-xs text-[var(--muted)]">
					<input
						data-field="groupAckReactions"
						type="checkbox"
						checked={groupAckReactions.value}
						onChange={(e) => {
							groupAckReactions.value = targetChecked(e);
						}}
					/>
					{t("channels:nostr.ackReactions")}
				</label>
				<AdvancedConfigPatchField
					value={advancedConfigPatch.value}
					onInput={(value) => {
						advancedConfigPatch.value = value;
					}}
				/>
				{error.value && <div className="text-xs text-[var(--error)] py-1">{error.value}</div>}
				<button className="provider-btn" onClick={onSubmit} disabled={saving.value}>
					{saving.value ? t("common:status.connecting") : t("channels:nostr.connect")}
				</button>
			</div>
		</Modal>
	);
}
