// ── Add Telegram modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { RichText } from "../../../components/RichText";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { ConnectionModeHint, finishDialog } from "../../ChannelsPage";
import { GuideSteps } from "../ChannelDialog";
import { DraftField, SecretField, SharedChannelFields } from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";

export function AddTelegramModal(): VNode {
	const form = useChannelForm(ChannelType.Telegram);
	const dmPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const tokenDraft = useSignal("");
	const username = accountDraft.value.trim();

	function onSubmit(): void {
		const wrong = {
			accountId: required(username, t("channels:validation.usernameRequired")),
			credential: required(tokenDraft.value, t("channels:slack.botTokenRequired")),
		};
		if (!form.check(wrong)) return;
		void form
			.connect(username, {
				token: tokenDraft.value.trim(),
				dm_policy: dmPolicy.value,
				mention_mode: mentionMode.value,
				allowlist: allowlistItems.value,
			})
			.then((connected) => {
				if (connected) finishDialog(ChannelType.Telegram);
			});
	}

	return (
		<ConnectDialog
			type={ChannelType.Telegram}
			title={t("onboarding:channel.connectTelegram")}
			form={form}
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
				required
				placeholder={t("channels:add.botUsernamePlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:add.botTokenLabel")}
				data-field="credential"
				required
				name="telegram_bot_token"
				placeholder="123456:ABC-DEF..."
				draft={tokenDraft}
			/>
			{username && (
				<p className="text-xs text-ink-muted">
					<RichText
						text={t("channels:telegram.chatWithBot", { username })}
						href={`https://t.me/${encodeURIComponent(username)}`}
					/>
				</p>
			)}
			<SharedChannelFields
				type={ChannelType.Telegram}
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				form={form}
				allowlistItems={allowlistItems}
			/>
		</ConnectDialog>
	);
}
