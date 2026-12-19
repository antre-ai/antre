// ── Add Slack modal ──────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddSlack } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChoiceField,
	DraftField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";

export function AddSlackModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const groupPolicy = useSignal("open");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const channelAllowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const botTokenDraft = useSignal("");
	const appTokenDraft = useSignal("");
	const apiBaseUrlDraft = useSignal("");
	const connectionMode = useSignal("socket_mode");
	const signingSecretDraft = useSignal("");
	const streamMode = useSignal("edit_in_place");
	const advancedConfigPatch = useSignal("");

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const botToken = botTokenDraft.value.trim();
		if (!accountId) {
			error.value = t("channels:validation.accountRequired");
			return;
		}
		if (!botToken) {
			error.value = t("channels:validation.botTokenRequired");
			return;
		}
		if (connectionMode.value === "socket_mode" && !appTokenDraft.value.trim()) {
			error.value = t("channels:validation.appTokenRequired");
			return;
		}
		if (connectionMode.value === "events_api" && !signingSecretDraft.value.trim()) {
			error.value = t("channels:validation.signingRequired");
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
		saving.value = true;
		const addConfig: ChannelConfig = {
			bot_token: botToken,
			app_token: appTokenDraft.value.trim(),
			connection_mode: connectionMode.value,
			dm_policy: dmPolicy.value,
			group_policy: groupPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
			channel_allowlist: channelAllowlistItems.value,
			stream_mode: streamMode.value,
		};
		if (connectionMode.value === "events_api") {
			addConfig.signing_secret = signingSecretDraft.value.trim();
		}
		if (apiBaseUrlDraft.value.trim()) {
			addConfig.api_base_url = apiBaseUrlDraft.value.trim();
		}
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		if (addConfig.stream_mode === "native") {
			addConfig.thread_replies = true;
			addConfig.rich_blocks = false;
		}
		addChannel(ChannelType.Slack, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddSlack.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				groupPolicy.value = "open";
				mentionMode.value = "mention";
				allowlistItems.value = [];
				channelAllowlistItems.value = [];
				accountDraft.value = "";
				botTokenDraft.value = "";
				appTokenDraft.value = "";
				apiBaseUrlDraft.value = "";
				signingSecretDraft.value = "";
				connectionMode.value = "socket_mode";
				streamMode.value = "edit_in_place";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.slackFailed");
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddSlack.value}
			onClose={() => {
				showAddSlack.value = false;
			}}
			title={t("channels:slack.connect")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:slack.connect")}
			busy={saving.value}
			error={error.value}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:slack.guideTitle")} data-testid="slack-setup-guide">
				<GuideSteps
					steps={[
						{ text: t("channels:slack.guide1"), links: { link: "https://api.slack.com/apps" } },
						t("channels:slack.guide2"),
						t("channels:slack.guide3"),
						t("channels:slack.guide4"),
						t("channels:slack.guide5"),
						t("channels:slack.guide6"),
						t("channels:slack.guide7"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Slack} />
			<DraftField
				label={t("channels:form.accountId")}
				data-field="accountId"
				placeholder={t("channels:slack.accountIdPlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:slack.botToken")}
				data-field="botToken"
				placeholder="xoxb-..."
				draft={botTokenDraft}
			/>
			<ChoiceField
				label={t("channels:slack.connectionMode")}
				data-field="connectionMode"
				choice={connectionMode}
				options={[
					{ value: "socket_mode", label: t("channels:slack.socketMode") },
					{ value: "events_api", label: t("channels:slack.eventsApi") },
				]}
			/>
			{connectionMode.value === "socket_mode" && (
				<SecretField
					key="appToken"
					label={t("channels:slack.appToken")}
					data-field="appToken"
					placeholder="xapp-..."
					draft={appTokenDraft}
				/>
			)}
			{connectionMode.value === "events_api" && (
				<SecretField
					key="signingSecret"
					label={t("channels:slack.signingSecret")}
					data-field="signingSecret"
					placeholder={t("channels:slack.signingSecretPlaceholder")}
					draft={signingSecretDraft}
				/>
			)}
			<DraftField
				label={t("channels:slack.apiBaseUrl")}
				hint={t("channels:slack.apiBaseUrlHint")}
				data-field="apiBaseUrl"
				type="url"
				mono
				autoComplete="off"
				autoCapitalize="none"
				autoCorrect="off"
				spellcheck={false}
				placeholder="https://slack.com/api"
				draft={apiBaseUrlDraft}
			/>
			<ChoiceField
				id="slack-stream-mode"
				label={t("channels:slack.streaming")}
				hint={t("channels:slack.nativeStreamingHint")}
				choice={streamMode}
				options={[
					{ value: "edit_in_place", label: t("channels:slack.streamEdit") },
					{ value: "native", label: t("channels:slack.streamNative") },
					{ value: "off", label: t("channels:slack.streamOff") },
				]}
			/>
			<ChoiceField
				label={t("channels:slack.groupPolicy")}
				data-field="groupPolicy"
				choice={groupPolicy}
				options={[
					{ value: "open", label: t("channels:slack.groupOpen") },
					{ value: "allowlist", label: t("channels:slack.groupAllowlist") },
					{ value: "disabled", label: t("channels:slack.groupDisabled") },
				]}
			/>
			<SharedChannelFields
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				addModel={addModel}
				addAccount={addAccount}
				allowlistItems={allowlistItems}
			/>
			<AllowlistField label={t("channels:slack.channelAllowlist")} items={channelAllowlistItems} />
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
