// ── Edit channel modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
	channelLabel,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
	parseChannelConfigPatch,
} from "../../../channel-utils";
import { RichText } from "../../../components/RichText";
import { Checkbox } from "../../../components/ui/Checkbox";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { useFormErrors } from "../../../components/ui/form-errors";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { SelectField } from "../../../components/ui/Select";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { ChannelType } from "../../../types";
import { showToast } from "../../../ui";
import { type Channel, type ChannelConfig, channelType, editingChannel, loadChannels } from "../../ChannelsPage";
import { ChannelDialog } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	ChannelModelField,
	ChoiceField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SecretField,
	SenderAllowlistField,
} from "../ChannelFields";
import { ADVANCED_FIELD, applyModelToConfig, applyNativeStreaming } from "../channel-form";
import { MatrixAutoJoinField, MatrixEncryptionNotice, MatrixOwnershipField, MatrixPinFields } from "../MatrixFields";

interface AgentChoice {
	id: string;
	name: string;
	emoji?: string;
}

export function EditChannelModal(): VNode | null {
	const agents = useSignal<AgentChoice[]>([]);

	useEffect(() => {
		sendRpc<{ agents?: AgentChoice[] }>("agents.list", {}).then((res) => {
			if (res?.ok) agents.value = res.payload?.agents || [];
		});
	}, []);

	const channel = editingChannel.value;
	return channel && <EditChannelForm channel={channel} agents={agents.value} />;
}

interface EditChannelFormProps {
	channel: Channel;
	agents: AgentChoice[];
}

/**
 * Mounted anew for each opening, so every choice starts from the saved one as it is drawn. An effect that copied
 * the settings afterwards could undo what was chosen in between.
 */
function EditChannelForm({ channel: ch, agents }: EditChannelFormProps): VNode {
	const cfg = ch.config || {};
	const chType = channelType(ch.type);
	const isTeams = chType === ChannelType.MsTeams;
	const isDiscord = chType === ChannelType.Discord;
	const isWhatsApp = chType === ChannelType.WhatsApp;
	const isTelegram = chType === ChannelType.Telegram;
	const isSlack = chType === ChannelType.Slack;
	const isMatrix = chType === ChannelType.Matrix;
	const isNostr = chType === ChannelType.Nostr;
	const isSignal = chType === ChannelType.Signal;
	const matrixStatus = ch.extra?.matrix;
	// Signed in through the browser: there is no password and no token to change here.
	const isOidc = isMatrix && (cfg.auth_mode || matrixStatus?.auth_mode) === "oidc";

	const errors = useFormErrors();
	const saving = useSignal(false);
	const open = useRef(true);
	useEffect(
		() => () => {
			open.current = false;
		},
		[],
	);
	const editModel = useSignal(cfg.model || "");
	const editAccount = useSignal(cfg.account_id || "");
	const editAgent = useSignal((cfg.agent_id as string) || "");
	const allowlistItems = useSignal<string[]>(cfg.allowlist || cfg.user_allowlist || cfg.allowed_pubkeys || []);
	const operatorItems = useSignal<string[]>(cfg.operators || []);
	const roomAllowlistItems = useSignal<string[]>(cfg.room_allowlist || cfg.group_allowlist || []);
	const editDmPolicy = useSignal(cfg.dm_policy || (isWhatsApp ? "open" : "allowlist"));
	const editMentionMode = useSignal((isNostr ? cfg.group_mention_mode : cfg.mention_mode) || "mention");
	const editRoomPolicy = useSignal(cfg.room_policy || "allowlist");
	const editAutoJoin = useSignal(cfg.auto_join || "always");
	const editGroupPolicy = useSignal(cfg.group_policy || "disabled");
	const editCredential = useSignal("");
	const editWebhookSecret = useSignal("");
	const editStreamMode = useSignal(cfg.stream_mode || "edit_in_place");
	const editReplyStyle = useSignal(cfg.reply_style || "top_level");
	const editWelcomeCard = useSignal(cfg.welcome_card !== false);
	const editBotName = useSignal(cfg.bot_name || "");
	const editNostrRelays = useSignal((cfg.relays || []).join(", "));
	const editMatrixHomeserver = useSignal(cfg.homeserver || "");
	const editMatrixUserId = useSignal(cfg.user_id || "");
	const editMatrixAuthMode = useSignal(isOidc ? "oidc" : cfg.password ? "password" : "access_token");
	const editMatrixDeviceDisplayName = useSignal(cfg.device_display_name || "");
	const editMatrixOwnershipMode = useSignal(
		normalizeMatrixOwnershipMode(
			cfg.ownership_mode || matrixStatus?.ownership_mode || (cfg.password || isOidc ? "antre_owned" : "user_managed"),
		),
	);
	const editMatrixOtpSelfApproval = useSignal(cfg.otp_self_approval !== false);
	const editMatrixOtpCooldown = useSignal(String(cfg.otp_cooldown_secs || 300));
	const editSignalAccount = useSignal(cfg.account || "");
	const editSignalHttpUrl = useSignal(cfg.http_url || "http://127.0.0.1:8080");
	const editSlackApiBaseUrl = useSignal(cfg.api_base_url || "https://slack.com/api");
	const editSlackAckReactions = useSignal(cfg.ack_reactions !== false);
	const editSlackReactionTriggers = useSignal(cfg.reaction_triggers === true);
	const editSlackRichBlocks = useSignal(cfg.rich_blocks === true);
	const editChannelNamePatterns = useSignal<string[]>((cfg.channel_name_patterns || []) as string[]);
	const editCategoryAllowlist = useSignal<string[]>((cfg.category_allowlist || []) as string[]);
	const editAdvancedConfigPatch = useSignal("");

	function addAgentToConfig(config: ChannelConfig): void {
		config.agent_id = editAgent.value || null;
	}

	function addChannelCredentials(config: ChannelConfig): void {
		if (isTeams) {
			config.app_id = cfg.app_id || ch.account_id;
			config.app_password = editCredential.value || cfg.app_password || "";
			const webhookSecret = editWebhookSecret.value.trim() || cfg.webhook_secret;
			if (webhookSecret) config.webhook_secret = webhookSecret;
		} else if (isDiscord) {
			config.token = editCredential.value || cfg.token || "";
		} else if (isTelegram) {
			config.token = cfg.token || "";
		} else if (isNostr) {
			config.secret_key = editCredential.value || cfg.secret_key || "";
			config.relays = editNostrRelays.value
				.split(",")
				.map((r) => r.trim())
				.filter(Boolean);
		} else if (isSignal) {
			config.account = editSignalAccount.value.trim();
			config.http_url = editSignalHttpUrl.value.trim() || "http://127.0.0.1:8080";
		} else if (isMatrix) {
			const authMode = normalizeMatrixAuthMode(editMatrixAuthMode.value);
			config.homeserver = editMatrixHomeserver.value || cfg.homeserver || "";
			config.device_display_name = editMatrixDeviceDisplayName.value.trim() || null;
			config.ownership_mode =
				authMode === "access_token" ? "user_managed" : normalizeMatrixOwnershipMode(editMatrixOwnershipMode.value);
			if (authMode === "oidc") return;
			config.user_id = editMatrixUserId.value || cfg.user_id || "";
			config.device_id = cfg.device_id || undefined;
			if (authMode === "password") {
				config.password = editCredential.value || cfg.password || "";
				config.access_token = "";
			} else {
				config.access_token = editCredential.value || cfg.access_token || "";
				config.password = null;
			}
		}
	}

	function buildUpdateConfig(): ChannelConfig {
		const updateConfig: ChannelConfig = {};
		updateConfig.dm_policy = editDmPolicy.value;
		updateConfig.allowlist = allowlistItems.value;
		updateConfig.operators = operatorItems.value;
		if (isMatrix) {
			updateConfig.user_allowlist = allowlistItems.value;
			updateConfig.room_policy = editRoomPolicy.value;
			updateConfig.auto_join = editAutoJoin.value;
			updateConfig.room_allowlist = roomAllowlistItems.value;
			updateConfig.otp_self_approval = editMatrixOtpSelfApproval.value;
			updateConfig.otp_cooldown_secs = normalizeMatrixOtpCooldown(editMatrixOtpCooldown.value);
		}
		if (isNostr) {
			updateConfig.allowed_pubkeys = allowlistItems.value;
			// Preserve OTP settings that have no dedicated UI fields yet.
			updateConfig.otp_self_approval = cfg.otp_self_approval !== false;
			updateConfig.otp_cooldown_secs = cfg.otp_cooldown_secs ?? 300;
		}
		if (isSignal) {
			updateConfig.group_policy = editGroupPolicy.value;
			updateConfig.group_allowlist = roomAllowlistItems.value;
			updateConfig.otp_self_approval = cfg.otp_self_approval !== false;
			updateConfig.otp_cooldown_secs = cfg.otp_cooldown_secs ?? 300;
			updateConfig.ignore_stories = cfg.ignore_stories !== false;
			updateConfig.text_chunk_limit = (cfg.text_chunk_limit as number) || 4000;
			if (cfg.account_uuid) updateConfig.account_uuid = cfg.account_uuid as string;
		}
		if (isNostr) updateConfig.group_mention_mode = editMentionMode.value;
		else if (!isWhatsApp) updateConfig.mention_mode = editMentionMode.value;
		if (isDiscord) {
			updateConfig.channel_name_patterns = editChannelNamePatterns.value;
			updateConfig.category_allowlist = editCategoryAllowlist.value;
		}
		if (isSlack) {
			updateConfig.api_base_url = editSlackApiBaseUrl.value.trim() || "https://slack.com/api";
			updateConfig.stream_mode = editStreamMode.value;
			updateConfig.thread_replies = editStreamMode.value === "native" ? true : cfg.thread_replies !== false;
			updateConfig.ack_reactions = editSlackAckReactions.value;
			updateConfig.reaction_triggers = editSlackReactionTriggers.value;
			updateConfig.rich_blocks = editSlackRichBlocks.value;
		}
		addChannelCredentials(updateConfig);
		applyModelToConfig(updateConfig, editModel.value, editAccount.value);
		// Sent even when empty: the saved settings are merged with these.
		updateConfig.account_id = editAccount.value || null;
		addAgentToConfig(updateConfig);
		if (isTeams) {
			updateConfig.stream_mode = editStreamMode.value;
			updateConfig.reply_style = editReplyStyle.value;
			updateConfig.welcome_card = editWelcomeCard.value;
			if (editBotName.value.trim()) updateConfig.bot_name = editBotName.value.trim();
		}
		return updateConfig;
	}

	function onSave(): void {
		const advancedPatch = parseChannelConfigPatch(editAdvancedConfigPatch.value);
		if (!advancedPatch.ok) {
			errors.accept({ [ADVANCED_FIELD]: advancedPatch.error });
			return;
		}
		errors.clear();
		saving.value = true;
		const updateConfig = buildUpdateConfig();
		Object.assign(updateConfig, advancedPatch.value);
		if (isSlack) applyNativeStreaming(updateConfig);
		sendRpc("channels.update", {
			type: channelType(ch.type),
			account_id: ch.account_id,
			config: updateConfig,
		}).then((res) => {
			saving.value = false;
			if (res?.ok) {
				// Closed while the server was saving: another channel may be open by now.
				if (open.current) editingChannel.value = null;
				loadChannels();
				return;
			}
			const reason = reasonOf(res?.error, t("common:errors.updateChannelFailed"));
			if (open.current) errors.refuse(reason);
			else showToast(t("channels:edit.saveFailed", { name: ch.name || ch.account_id, reason }), "error");
		});
	}

	const matrixAuthMode = editMatrixAuthMode.value;
	const matrixUserId = cfg.user_id || matrixStatus?.user_id;
	const oidcFacts: KeyValueItem[] = [
		{ label: t("channels:matrix.authLabel"), value: t("channels:matrix.signedInOidc") },
	];
	if (matrixUserId) {
		oidcFacts.push({ label: t("channels:matrix.userShort"), value: matrixUserId, mono: true, copy: matrixUserId });
	}
	const keepHint = t("channels:edit.keepExisting");

	return (
		<ChannelDialog
			open
			onClose={() => {
				editingChannel.value = null;
			}}
			title={t("channels:page.editTitle", { name: ch.name || ch.account_id })}
			subtitle={
				<>
					{channelLabel(ch.type)}
					{isTelegram && ch.account_id && (
						<>
							{" · "}
							<ExternalLink href={`https://t.me/${ch.account_id}`}>t.me/{ch.account_id}</ExternalLink>
						</>
					)}
				</>
			}
			submitLabel={saving.value ? t("common:actions.saving") : t("channels:edit.saveChangesBtn")}
			busy={saving.value}
			errors={errors}
			onSubmit={onSave}
		>
			{isTeams && (
				<>
					<SecretField label={t("channels:teams.appPassword")} hint={keepHint} draft={editCredential} />
					<SecretField label={t("channels:teams.webhookSecret")} hint={keepHint} draft={editWebhookSecret} />
					<div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
						<ChoiceField
							label={t("channels:edit.streaming")}
							choice={editStreamMode}
							options={[
								{ value: "edit_in_place", label: t("channels:edit.streamEditLive") },
								{ value: "off", label: t("channels:slack.streamOff") },
							]}
						/>
						<ChoiceField
							label={t("channels:edit.replyStyle")}
							choice={editReplyStyle}
							options={[
								{ value: "top_level", label: t("channels:edit.topLevel") },
								{ value: "thread", label: t("channels:edit.inThread") },
							]}
						/>
					</div>
					<DraftField label={t("channels:edit.botName")} placeholder="Antre" draft={editBotName} />
					<Checkbox
						label={t("channels:edit.welcomeCard")}
						checked={editWelcomeCard.value}
						onChange={(checked) => {
							editWelcomeCard.value = checked;
						}}
					/>
				</>
			)}
			{isDiscord && (
				<>
					<SecretField label={t("channels:discord.botToken")} hint={keepHint} draft={editCredential} />
					<AllowlistField
						label={t("channels:discord.channelPatterns")}
						hint={t("channels:discord.patternHint")}
						items={editChannelNamePatterns}
						example="ticket-*"
					/>
					<AllowlistField
						label={t("channels:discord.categoryIds")}
						hint={t("channels:discord.categoryHint")}
						items={editCategoryAllowlist}
						example="123456789012345678"
					/>
				</>
			)}
			{isSlack && (
				<>
					<DraftField
						label={t("channels:slack.apiBaseUrl")}
						hint={t("channels:edit.slackEndpointHint")}
						type="url"
						mono
						autoComplete="off"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						placeholder="https://slack.com/api"
						draft={editSlackApiBaseUrl}
					/>
					<SelectField
						id="edit-slack-stream-mode"
						label={t("channels:slack.streaming")}
						hint={t("channels:slack.streamHint")}
						value={editStreamMode.value}
						onChange={(mode) => {
							editStreamMode.value = mode;
							if (mode === "native") editSlackRichBlocks.value = false;
						}}
						options={[
							{ value: "edit_in_place", label: t("channels:slack.streamEdit") },
							{ value: "native", label: t("channels:slack.streamNative") },
							{ value: "off", label: t("channels:slack.streamOff") },
						]}
					/>
					<Checkbox
						label={t("channels:edit.ackReactions")}
						hint={t("channels:edit.ackReactionsHint")}
						checked={editSlackAckReactions.value}
						onChange={(checked) => {
							editSlackAckReactions.value = checked;
						}}
					/>
					<Checkbox
						label={t("channels:edit.reactionTriggers")}
						hint={<RichText text={t("channels:edit.reactionTriggersHint")} />}
						checked={editSlackReactionTriggers.value}
						onChange={(checked) => {
							editSlackReactionTriggers.value = checked;
						}}
					/>
					<Checkbox
						label={t("channels:edit.blockKit")}
						hint={t("channels:edit.blockKitHint")}
						checked={editSlackRichBlocks.value}
						onChange={(checked) => {
							editSlackRichBlocks.value = checked;
							if (checked && editStreamMode.value === "native") editStreamMode.value = "edit_in_place";
						}}
					/>
				</>
			)}
			{isNostr && (
				<>
					<SecretField label={t("channels:nostr.secretKey")} hint={keepHint} draft={editCredential} />
					<DraftField label={t("channels:nostr.relays")} data-field="relays" mono draft={editNostrRelays} />
				</>
			)}
			{isSignal && (
				<>
					<DraftField
						label={t("channels:edit.signalAccount")}
						placeholder={t("channels:signal.accountPlaceholder")}
						draft={editSignalAccount}
					/>
					<DraftField
						label={t("channels:signal.daemonUrl")}
						type="url"
						mono
						placeholder="http://127.0.0.1:8080"
						draft={editSignalHttpUrl}
					/>
				</>
			)}
			{isMatrix && (
				<>
					{isOidc ? (
						<KeyValue items={oidcFacts} />
					) : (
						<SelectField
							label={t("channels:matrix.authLabel")}
							hint={matrixAuthModeGuidance(matrixAuthMode)}
							data-field="authMode"
							value={matrixAuthMode}
							onChange={(mode) => {
								editMatrixAuthMode.value = normalizeMatrixAuthMode(mode);
							}}
							options={[
								{ value: "access_token", label: t("channels:matrix.authAccessToken") },
								{ value: "password", label: t("channels:matrix.authPassword") },
							]}
						/>
					)}
					<MatrixEncryptionNotice />
					<MatrixOwnershipField authMode={matrixAuthMode} ownership={editMatrixOwnershipMode} />
					<DraftField
						label={t("channels:matrix.homeserverLabel")}
						data-field="homeserver"
						mono
						draft={editMatrixHomeserver}
					/>
					{!isOidc && (
						<>
							<DraftField
								label={t(matrixAuthMode === "password" ? "channels:matrix.userId" : "channels:matrix.userIdOptional")}
								data-field="userId"
								required={matrixAuthMode === "password"}
								draft={editMatrixUserId}
							/>
							<SecretField
								label={matrixCredentialLabel(matrixAuthMode)}
								hint={
									<>
										{keepHint} <ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
									</>
								}
								data-field="credential"
								placeholder={matrixCredentialPlaceholder(matrixAuthMode)}
								draft={editCredential}
							/>
						</>
					)}
					<DraftField label={t("channels:matrix.deviceName")} draft={editMatrixDeviceDisplayName} />
				</>
			)}
			<DmPolicyField policy={editDmPolicy} />
			{isMatrix && <PlacePolicyField type={chType} policy={editRoomPolicy} />}
			{isSignal && <PlacePolicyField type={chType} policy={editGroupPolicy} />}
			{!isWhatsApp && (
				<MentionModeField type={chType} policy={editMentionMode} field={isNostr ? "groupMentionMode" : undefined} />
			)}
			{isMatrix && (
				<>
					<MatrixAutoJoinField policy={editAutoJoin} />
					<MatrixPinFields selfApproval={editMatrixOtpSelfApproval} cooldown={editMatrixOtpCooldown} />
				</>
			)}
			<ChannelModelField model={editModel} account={editAccount} />
			<ChoiceField
				label={t("channels:edit.agent")}
				choice={editAgent}
				options={[
					{ value: "", label: t("channels:edit.defaultAgent") },
					...agents.map((agent) => ({
						value: agent.id,
						label: agent.emoji ? `${agent.emoji} ${agent.name}` : agent.name,
					})),
				]}
			/>
			<SenderAllowlistField type={chType} items={allowlistItems} />
			{isMatrix && (
				<AllowlistField
					label={t("channels:matrix.roomAllowlist")}
					items={roomAllowlistItems}
					example="!room:matrix.org"
					preserveAt
				/>
			)}
			{isSignal && (
				<AllowlistField
					label={t("channels:signal.groupAllowlist")}
					items={roomAllowlistItems}
					placeholder={t("channels:signal.groupIdPlaceholder")}
				/>
			)}
			<div className="flex flex-col gap-1.5" data-testid="operators-field">
				<AllowlistField
					label={t("channels:edit.operators")}
					hint={
						<span data-testid="operators-description">
							<RichText text={t("channels:edit.operatorsHint")} />
						</span>
					}
					items={operatorItems}
					preserveAt
					placeholder={t("channels:edit.operatorPlaceholder")}
				/>
				<p className="text-xs text-ink-muted" data-testid="operators-hint">
					{operatorItems.value.length > 0 ? t("channels:edit.operatorsSet") : t("channels:edit.operatorsNone")}
				</p>
			</div>
			<AdvancedConfigPatchField patch={editAdvancedConfigPatch} currentConfig={cfg} />
		</ChannelDialog>
	);
}
