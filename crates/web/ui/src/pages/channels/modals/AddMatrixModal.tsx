// ── Add Matrix modal ─────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useRef } from "preact/hooks";

import {
	addChannel,
	deriveMatrixAccountId,
	fetchChannelStatus,
	MATRIX_DEFAULT_HOMESERVER,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	matrixEncryptionGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
	parseChannelConfigPatch,
	validateChannelFields,
} from "../../../channel-utils";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { SelectField } from "../../../components/ui/Select";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddMatrix } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	SecretField,
} from "../ChannelFields";
import { MatrixAutoJoinField, MatrixOwnershipField, MatrixPinFields, MatrixRoomPolicyField } from "../MatrixFields";

export function AddMatrixModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const roomPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const autoJoin = useSignal("always");
	const userAllowlistItems = useSignal<string[]>([]);
	const roomAllowlistItems = useSignal<string[]>([]);
	const homeserverDraft = useSignal(MATRIX_DEFAULT_HOMESERVER);
	const authModeDraft = useSignal("oidc");
	const userIdDraft = useSignal("");
	const credentialDraft = useSignal("");
	const deviceDisplayNameDraft = useSignal("");
	const ownershipModeDraft = useSignal("antre_owned");
	const oidcWaiting = useSignal(false);
	const oidcPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const otpSelfApprovalDraft = useSignal(true);
	const otpCooldownDraft = useSignal("300");
	const advancedConfigPatch = useSignal("");

	function resetForm(): void {
		if (oidcPollRef.current) {
			clearInterval(oidcPollRef.current);
			oidcPollRef.current = null;
		}
		addModel.value = "";
		addAccount.value = "";
		dmPolicy.value = "allowlist";
		roomPolicy.value = "allowlist";
		mentionMode.value = "mention";
		autoJoin.value = "always";
		userAllowlistItems.value = [];
		roomAllowlistItems.value = [];
		homeserverDraft.value = MATRIX_DEFAULT_HOMESERVER;
		authModeDraft.value = "oidc";
		userIdDraft.value = "";
		credentialDraft.value = "";
		deviceDisplayNameDraft.value = "";
		ownershipModeDraft.value = "antre_owned";
		otpSelfApprovalDraft.value = true;
		otpCooldownDraft.value = "300";
		advancedConfigPatch.value = "";
		oidcWaiting.value = false;
	}

	function onSubmit(): void {
		const authMode = normalizeMatrixAuthMode(authModeDraft.value);
		const credential = credentialDraft.value.trim();
		const homeserver = homeserverDraft.value.trim();
		const userId = userIdDraft.value.trim();
		const accountId = deriveMatrixAccountId({ userId, homeserver });
		const v = validateChannelFields(ChannelType.Matrix, accountId, credential, {
			matrixAuthMode: authMode,
			matrixUserId: userId,
		});
		if (!v.valid) {
			error.value = v.error;
			return;
		}
		if (!homeserver) {
			error.value = t("channels:validation.homeserverRequired");
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
		saving.value = true;

		if (authMode === "oidc") {
			const redirectUri = `${window.location.origin}/auth/callback`;
			const oidcConfig: ChannelConfig = {
				homeserver,
				ownership_mode: normalizeMatrixOwnershipMode(ownershipModeDraft.value),
				dm_policy: dmPolicy.value,
				room_policy: roomPolicy.value,
				mention_mode: mentionMode.value,
				auto_join: autoJoin.value,
				user_allowlist: userAllowlistItems.value,
				room_allowlist: roomAllowlistItems.value,
				otp_self_approval: otpSelfApprovalDraft.value,
				otp_cooldown_secs: normalizeMatrixOtpCooldown(otpCooldownDraft.value),
			};
			if (deviceDisplayNameDraft.value.trim()) oidcConfig.device_display_name = deviceDisplayNameDraft.value.trim();
			applyModelToConfig(oidcConfig, addModel.value, addAccount.value);
			Object.assign(oidcConfig, advancedPatch.value);
			sendRpc("channels.oauth_start", {
				account_id: accountId,
				homeserver,
				redirect_uri: redirectUri,
				config: oidcConfig,
			}).then((res) => {
				const r = res as {
					ok?: boolean;
					payload?: { auth_url?: string };
					error?: { message?: string; detail?: string };
				};
				if (r?.ok && r.payload?.auth_url) {
					oidcWaiting.value = true;
					saving.value = false;
					window.open(r.payload.auth_url, "_blank", "noopener");
					let pollCount = 0;
					oidcPollRef.current = setInterval(() => {
						pollCount++;
						if (pollCount > 120) {
							clearInterval(oidcPollRef.current!);
							oidcPollRef.current = null;
							oidcWaiting.value = false;
							error.value = t("channels:matrix.oidcTimedOut");
							return;
						}
						fetchChannelStatus().then((statusRes: unknown) => {
							const sr = statusRes as {
								ok?: boolean;
								payload?: { channels?: Array<{ account_id?: string; status?: string }> };
							};
							if (!sr?.ok) return;
							const channels = sr.payload?.channels || [];
							if (channels.some((ch) => ch.account_id === accountId && ch.status === "connected")) {
								clearInterval(oidcPollRef.current!);
								oidcPollRef.current = null;
								oidcWaiting.value = false;
								showAddMatrix.value = false;
								resetForm();
								loadChannels();
							}
						});
					}, 1000);
				} else {
					saving.value = false;
					error.value = r?.error?.message || r?.error?.detail || t("common:errors.oidcStartFailed");
				}
			});
			return;
		}

		const addConfig: ChannelConfig = {
			homeserver,
			ownership_mode: authMode === "password" ? normalizeMatrixOwnershipMode(ownershipModeDraft.value) : "user_managed",
			dm_policy: dmPolicy.value,
			room_policy: roomPolicy.value,
			mention_mode: mentionMode.value,
			auto_join: autoJoin.value,
			user_allowlist: userAllowlistItems.value,
			room_allowlist: roomAllowlistItems.value,
			otp_self_approval: otpSelfApprovalDraft.value,
			otp_cooldown_secs: normalizeMatrixOtpCooldown(otpCooldownDraft.value),
		};
		if (authMode === "password") {
			addConfig.password = credential;
		} else {
			addConfig.access_token = credential;
		}
		if (userId) addConfig.user_id = userId;
		if (deviceDisplayNameDraft.value.trim()) addConfig.device_display_name = deviceDisplayNameDraft.value.trim();
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.Matrix, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddMatrix.value = false;
				resetForm();
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.matrixFailed");
			}
		});
	}

	const authMode = authModeDraft.value;
	const submitLabel = saving.value
		? t("common:status.connecting")
		: oidcWaiting.value
			? t("channels:matrix.waitingOidc")
			: authMode === "oidc"
				? t("channels:matrix.authOidcBtn")
				: t("channels:matrix.connect");

	return (
		<ChannelDialog
			open={showAddMatrix.value}
			onClose={() => {
				showAddMatrix.value = false;
			}}
			title={t("channels:matrix.connect")}
			submitLabel={submitLabel}
			busy={saving.value || oidcWaiting.value}
			error={error.value}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:matrix.connectTitle")}>
				<GuideSteps
					steps={[
						`${t("channels:matrix.stepHomeserverBefore")} <code>${MATRIX_DEFAULT_HOMESERVER}</code> ${t("channels:matrix.stepHomeserverAfter")}`,
						t("channels:matrix.stepOidc"),
						t("channels:matrix.stepAccountId"),
					]}
				/>
			</Notice>
			<Notice tone="info" title={t("channels:matrix.encryptedNeedsOidc")}>
				{matrixEncryptionGuidance()}
			</Notice>
			<ConnectionModeHint type={ChannelType.Matrix} />
			<DraftField
				label={t("channels:matrix.homeserverLabel")}
				data-field="homeserver"
				mono
				autoComplete="off"
				autoCapitalize="none"
				autoCorrect="off"
				spellcheck={false}
				placeholder={MATRIX_DEFAULT_HOMESERVER}
				draft={homeserverDraft}
			/>
			<SelectField
				label={t("channels:matrix.authLabel")}
				hint={matrixAuthModeGuidance(authMode)}
				data-field="authMode"
				value={authMode}
				onChange={(mode) => {
					authModeDraft.value = normalizeMatrixAuthMode(mode);
				}}
				options={[
					{ value: "oidc", label: t("channels:matrix.authOidc") },
					{ value: "password", label: t("channels:matrix.authPassword") },
					{ value: "access_token", label: t("channels:matrix.authAccessToken") },
				]}
			/>
			<MatrixOwnershipField authMode={authMode} ownership={ownershipModeDraft} />
			{authMode !== "oidc" && (
				<>
					<DraftField
						label={t(authMode === "password" ? "channels:matrix.userIdRequired" : "channels:matrix.userIdOptional")}
						data-field="userId"
						placeholder="@bot:example.com"
						draft={userIdDraft}
					/>
					<SecretField
						label={matrixCredentialLabel(authMode)}
						hint={
							<>
								{authMode === "password" ? (
									t("channels:matrix.passwordHelp")
								) : (
									<>
										{t("channels:matrix.tokenWhere")}{" "}
										<span className="font-code">{t("channels:matrix.tokenPath")}</span>.{" "}
										{t("channels:matrix.tokenNoEncryption")}
									</>
								)}{" "}
								<ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
							</>
						}
						data-field="credential"
						placeholder={matrixCredentialPlaceholder(authMode)}
						draft={credentialDraft}
					/>
				</>
			)}
			<DraftField
				label={t("channels:matrix.deviceName")}
				data-field="deviceDisplayName"
				placeholder="Antre Matrix Bot"
				draft={deviceDisplayNameDraft}
			/>
			<DmPolicyField policy={dmPolicy} />
			<MatrixRoomPolicyField policy={roomPolicy} />
			<MentionModeField
				policy={mentionMode}
				label={t("channels:matrix.mentionMode")}
				mention={t("channels:matrix.mustMention")}
				none={t("channels:matrix.neverInRooms")}
			/>
			<MatrixAutoJoinField policy={autoJoin} />
			<MatrixPinFields selfApproval={otpSelfApprovalDraft} cooldown={otpCooldownDraft} />
			<ChannelModelField model={addModel} account={addAccount} />
			<AllowlistField label={t("channels:matrix.dmAllowlist")} items={userAllowlistItems} preserveAt />
			<AllowlistField label={t("channels:matrix.roomAllowlist")} items={roomAllowlistItems} preserveAt />
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
