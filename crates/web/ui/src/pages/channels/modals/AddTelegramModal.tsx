// ── Add Telegram modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch, validateChannelFields } from "../../../channel-utils";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType, type RpcError } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddTelegram } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	applyModelToConfig,
	DraftField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";

export function AddTelegramModal(): VNode {
	const errors = useFormErrors();
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const tokenDraft = useSignal("");
	const advancedConfigPatch = useSignal("");
	const username = accountDraft.value.trim();

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const credential = tokenDraft.value.trim();
		const v = validateChannelFields(ChannelType.Telegram, accountId, credential);
		if (!v.valid) {
			errors.blame(v.field, v.error);
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			errors.blame(ADVANCED_FIELD, advancedPatch.error);
			return;
		}
		errors.clear();
		saving.value = true;
		const addConfig: ChannelConfig = {
			token: credential,
			dm_policy: dmPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
		};
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.Telegram, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				showAddTelegram.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				mentionMode.value = "mention";
				allowlistItems.value = [];
				accountDraft.value = "";
				tokenDraft.value = "";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.connectChannelFailed")));
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddTelegram.value}
			onClose={() => {
				showAddTelegram.value = false;
			}}
			title={t("onboarding:channel.connectTelegram")}
			submitLabel={saving.value ? t("common:status.connecting") : t("onboarding:channel.connectTelegram")}
			busy={saving.value}
			errors={errors}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:add.helpHeading")}>
				<GuideSteps
					steps={[
						{ text: t("channels:telegram.step1"), links: { link: "https://t.me/BotFather" } },
						t("channels:add.helpStep2"),
						t("onboarding:channel.step3"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Telegram} />
			<DraftField
				label={t("channels:add.botUsernameLabel")}
				data-field="accountId"
				placeholder={t("channels:add.botUsernamePlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:add.botTokenLabel")}
				data-field="credential"
				name="telegram_bot_token"
				placeholder="123456:ABC-DEF..."
				draft={tokenDraft}
			/>
			{username && (
				<p className="text-xs text-ink-muted">
					{t("channels:telegram.chatWithBot")}{" "}
					<ExternalLink href={`https://t.me/${encodeURIComponent(username)}`}>t.me/{username}</ExternalLink>
				</p>
			)}
			<SharedChannelFields
				type={ChannelType.Telegram}
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				addModel={addModel}
				addAccount={addAccount}
				allowlistItems={allowlistItems}
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
