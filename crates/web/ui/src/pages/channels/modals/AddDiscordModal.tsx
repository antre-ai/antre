// ── Add Discord modal ────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch, validateChannelFields } from "../../../channel-utils";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType, type RpcError } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddDiscord } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	DraftField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";

// ── Discord invite URL helper ────────────────────────────────

function discordInviteUrl(token: string): string {
	if (!token) return "";
	const parts = token.split(".");
	if (parts.length < 3) return "";
	try {
		const id = atob(parts[0]);
		if (!/^\d+$/.test(id)) return "";
		return `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot&permissions=100352`;
	} catch {
		return "";
	}
}

export function AddDiscordModal(): VNode {
	const errors = useFormErrors();
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const channelNamePatterns = useSignal<string[]>([]);
	const categoryAllowlist = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const tokenDraft = useSignal("");
	const advancedConfigPatch = useSignal("");

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const credential = tokenDraft.value.trim();
		const v = validateChannelFields(ChannelType.Discord, accountId, credential);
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
		if (channelNamePatterns.value.length > 0) addConfig.channel_name_patterns = channelNamePatterns.value;
		if (categoryAllowlist.value.length > 0) addConfig.category_allowlist = categoryAllowlist.value;
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.Discord, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				showAddDiscord.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				mentionMode.value = "mention";
				allowlistItems.value = [];
				channelNamePatterns.value = [];
				categoryAllowlist.value = [];
				accountDraft.value = "";
				tokenDraft.value = "";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.connectChannelFailed")));
			}
		});
	}

	const inviteUrl = discordInviteUrl(tokenDraft.value);

	return (
		<ChannelDialog
			open={showAddDiscord.value}
			onClose={() => {
				showAddDiscord.value = false;
			}}
			title={t("channels:page.connectDiscord")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:page.connectDiscord")}
			busy={saving.value}
			errors={errors}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:discord.guideTitle")}>
				<GuideSteps
					steps={[
						{ text: t("channels:discord.step1"), links: { link: "https://discord.com/developers/applications" } },
						t("channels:discord.step2"),
						t("channels:discord.step3Plain"),
						t("channels:discord.step4"),
						t("channels:discord.step5"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Discord} />
			<DraftField
				label={t("channels:form.accountId")}
				data-field="accountId"
				placeholder={t("channels:discord.accountIdPlaceholder2")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:discord.botToken")}
				data-field="credential"
				name="discord_bot_token"
				placeholder={t("channels:discord.tokenPlaceholder")}
				draft={tokenDraft}
			/>
			{inviteUrl && (
				<Notice tone="info" title={t("channels:discord.inviteTitle")}>
					{t("channels:discord.inviteHint")} <ExternalLink href={inviteUrl}>{inviteUrl}</ExternalLink>
				</Notice>
			)}
			<SharedChannelFields
				type={ChannelType.Discord}
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				addModel={addModel}
				addAccount={addAccount}
				allowlistItems={allowlistItems}
			/>
			<AllowlistField
				label={t("channels:discord.channelPatterns")}
				hint={t("channels:discord.patternHint")}
				items={channelNamePatterns}
				example="ticket-*"
			/>
			<AllowlistField
				label={t("channels:discord.categoryIds")}
				hint={t("channels:discord.categoryHint")}
				items={categoryAllowlist}
				example="123456789012345678"
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
