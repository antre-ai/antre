// ── Add Discord modal ────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { discordInviteUrl } from "../../../channel-utils";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, finishDialog } from "../../ChannelsPage";
import { GuideSteps } from "../ChannelDialog";
import { AllowlistField, DraftField, SecretField, SharedChannelFields } from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";

export function AddDiscordModal(): VNode {
	const form = useChannelForm(ChannelType.Discord);
	const dmPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const channelNamePatterns = useSignal<string[]>([]);
	const categoryAllowlist = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const tokenDraft = useSignal("");

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const wrong = {
			accountId: required(accountId, t("channels:form.accountIdRequired")),
			credential: required(tokenDraft.value, t("channels:slack.botTokenRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			token: tokenDraft.value.trim(),
			dm_policy: dmPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
		};
		if (channelNamePatterns.value.length > 0) config.channel_name_patterns = channelNamePatterns.value;
		if (categoryAllowlist.value.length > 0) config.category_allowlist = categoryAllowlist.value;
		void form.connect(accountId, config).then((connected) => {
			if (connected) finishDialog(ChannelType.Discord);
		});
	}

	const inviteUrl = discordInviteUrl(tokenDraft.value);

	return (
		<ConnectDialog type={ChannelType.Discord} title={t("channels:page.connectDiscord")} form={form} onSubmit={onSubmit}>
			<Notice tone="neutral" title={t("channels:discord.guideTitle")}>
				<GuideSteps
					steps={[
						{ text: t("channels:discord.step1"), links: { link: "https://discord.com/developers/applications" } },
						t("channels:discord.step2"),
						t("channels:discord.step3"),
						t("channels:discord.step4"),
						t("channels:discord.step5"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Discord} />
			<DraftField
				label={t("channels:form.accountId")}
				data-field="accountId"
				required
				placeholder={t("channels:discord.accountIdPlaceholder2")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:discord.botToken")}
				data-field="credential"
				required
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
				form={form}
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
		</ConnectDialog>
	);
}
