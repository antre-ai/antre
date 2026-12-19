// ── Edit channel modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import {
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	matrixEncryptionGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
	parseChannelConfigPatch,
} from "../../../channel-utils";
import { RichText } from "../../../components/RichText";
import { Checkbox } from "../../../components/ui/Checkbox";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { SelectField } from "../../../components/ui/Select";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import {
	type Channel,
	type ChannelConfig,
	channelLabel,
	channelType,
	editingChannel,
	loadChannels,
} from "../../ChannelsPage";
import { ChannelDialog } from "../ChannelDialog";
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
import { MatrixAutoJoinField, MatrixOwnershipField, MatrixPinFields, MatrixRoomPolicyField } from "../MatrixFields";
import { SignalGroupPolicyField } from "../SignalFields";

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

	const error = useSignal("");
	const saving = useSignal(false);
	const editModel = useSignal(cfg.model || "");
	const editAccount = useSignal(cfg.account_id || "");
	const editAgent = useSignal((cfg.agent_id as string) || "");
	const allowlistItems = useSignal<string[]>(cfg.allowlist || cfg.user_allowlist || cfg.allowed_pubkeys || []);
	const operatorItems = useSignal<string[]>(cfg.operators || []);
	const roomAllowlistItems = useSignal<string[]>(cfg.room_allowlist || cfg.group_allowlist || []);
	const editDmPolicy = useSignal(cfg.dm_policy || (isWhatsApp ? "open" : "allowlist"));
	const editMentionMode = useSignal(cfg.mention_mode || "mention");
	const editRoomPolicy = useSignal(cfg.room_policy || "allowlist");
	const editAutoJoin = useSignal(cfg.auto_join || "always");
	const editGroupPolicy = useSignal(cfg.group_policy || "disabled");
	const editCredential = useSignal("");
	const editWebhookSecret = useSignal(cfg.webhook_secret || "");
	const editStreamMode = useSignal(cfg.stream_mode || "edit_in_place");
	const editReplyStyle = useSignal(cfg.reply_style || "top_level");
	const editWelcomeCard = useSignal(cfg.welcome_card !== false);
	const editBotName = useSignal(cfg.bot_name || "");
	const editNostrRelays = useSignal((cfg.relays || []).join(", "));
	const editMatrixHomeserver = useSignal(cfg.homeserver || "");
	const editMatrixUserId = useSignal(cfg.user_id || "");
	const editMatrixAuthMode = useSignal(cfg.password ? "password" : "access_token");
	const editMatrixDeviceDisplayName = useSignal(cfg.device_display_name || "");
	const editMatrixOwnershipMode = useSignal(
		normalizeMatrixOwnershipMode(cfg.ownership_mode || (cfg.password ? "antre_owned" : "user_managed")),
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
			if (editWebhookSecret.value.trim()) config.webhook_secret = editWebhookSecret.value.trim();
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
			config.homeserver = editMatrixHomeserver.value || cfg.homeserver || "";
			config.user_id = editMatrixUserId.value || cfg.user_id || "";
			config.device_id = cfg.device_id || undefined;
			config.device_display_name = editMatrixDeviceDisplayName.value.trim() || null;
			config.ownership_mode =
				normalizeMatrixAuthMode(editMatrixAuthMode.value) === "password"
					? normalizeMatrixOwnershipMode(editMatrixOwnershipMode.value)
					: "user_managed";
			if (normalizeMatrixAuthMode(editMatrixAuthMode.value) === "password") {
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
		if (!(isWhatsApp || isNostr)) {
			updateConfig.mention_mode = editMentionMode.value;
		}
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
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
		saving.value = true;
		const updateConfig = buildUpdateConfig();
		Object.assign(updateConfig, advancedPatch.value);
		if (isSlack && updateConfig.stream_mode === "native") {
			updateConfig.thread_replies = true;
			updateConfig.rich_blocks = false;
		}
		sendRpc("channels.update", {
			type: channelType(ch.type),
			account_id: ch.account_id,
			config: updateConfig,
		}).then((res) => {
			saving.value = false;
			if (res?.ok) {
				editingChannel.value = null;
				loadChannels();
			} else {
				error.value =
					(res?.error as { message?: string; detail?: string })?.message ||
					(res?.error as { detail?: string })?.detail ||
					t("common:errors.updateChannelFailed");
			}
		});
	}

	const matrixAuthMode = editMatrixAuthMode.value;
	const keepHint = t("channels:edit.keepExisting");

	return (
		<ChannelDialog
			open
			onClose={() => {
				editingChannel.value = null;
			}}
			title={t("channels:edit.title", { channel: channelLabel(ch.type) })}
			subtitle={
				<>
					{ch.name || ch.account_id}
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
			error={error.value}
			onSubmit={onSave}
		>
			{isTeams && (
				<>
					<SecretField label={t("channels:teams.appPassword")} hint={keepHint} draft={editCredential} />
					<DraftField label={t("channels:teams.webhookSecret")} draft={editWebhookSecret} />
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
						placeholder={t("channels:discord.patternPlaceholder")}
					/>
					<AllowlistField
						label={t("channels:discord.categoryIds")}
						hint={t("channels:discord.categoryHint")}
						items={editCategoryAllowlist}
						placeholder={t("channels:discord.categoryPlaceholder")}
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
					<Notice tone="info" title={t("channels:matrix.encryptedNeedsPassword")}>
						{matrixEncryptionGuidance()}
					</Notice>
					<SelectField
						label={t("channels:matrix.authLabel")}
						hint={matrixAuthModeGuidance(matrixAuthMode)}
						value={matrixAuthMode}
						onChange={(mode) => {
							editMatrixAuthMode.value = normalizeMatrixAuthMode(mode);
						}}
						options={[
							{ value: "access_token", label: t("channels:matrix.authAccessToken") },
							{ value: "password", label: t("channels:matrix.authPassword") },
						]}
					/>
					<MatrixOwnershipField authMode={matrixAuthMode} ownership={editMatrixOwnershipMode} />
					<DraftField
						label={t("channels:matrix.homeserverLabel")}
						data-field="homeserver"
						mono
						draft={editMatrixHomeserver}
					/>
					<DraftField
						label={t(
							matrixAuthMode === "password" ? "channels:matrix.userIdRequired" : "channels:matrix.userIdOptional",
						)}
						data-field="userId"
						draft={editMatrixUserId}
					/>
					<SecretField
						label={matrixCredentialLabel(matrixAuthMode)}
						hint={
							<>
								{keepHint}{" "}
								{t(
									matrixAuthMode === "password"
										? "channels:edit.matrixPasswordNeeded"
										: "channels:matrix.tokenNoEncryption",
								)}{" "}
								<ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
							</>
						}
						placeholder={matrixCredentialPlaceholder(matrixAuthMode)}
						draft={editCredential}
					/>
					<DraftField label={t("channels:matrix.deviceName")} draft={editMatrixDeviceDisplayName} />
				</>
			)}
			<DmPolicyField policy={editDmPolicy} openFirst={isWhatsApp} />
			{!isWhatsApp && <MentionModeField policy={editMentionMode} />}
			{isMatrix && (
				<>
					<MatrixPinFields selfApproval={editMatrixOtpSelfApproval} cooldown={editMatrixOtpCooldown} />
					<MatrixRoomPolicyField policy={editRoomPolicy} />
					<MatrixAutoJoinField policy={editAutoJoin} />
				</>
			)}
			{isSignal && <SignalGroupPolicyField policy={editGroupPolicy} />}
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
			<AllowlistField label={t("channels:form.dmAllowlistLabel")} items={allowlistItems} preserveAt={isMatrix} />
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
			{isMatrix && <AllowlistField label={t("channels:edit.roomAllowlist")} items={roomAllowlistItems} preserveAt />}
			{isSignal && <AllowlistField label={t("channels:signal.groupAllowlist")} items={roomAllowlistItems} />}
			<AdvancedConfigPatchField patch={editAdvancedConfigPatch} currentConfig={cfg} />
		</ChannelDialog>
	);
}
