// ── Add Matrix modal ─────────────────────────────────────────

import { type Signal, signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";

import {
	addChannel,
	deriveMatrixAccountId,
	fetchChannelStatus,
	MATRIX_DEFAULT_HOMESERVER,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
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
import { ChannelType, type RpcError, type RpcResponse } from "../../../types";
import { type Channel, type ChannelConfig, ConnectionModeHint, loadChannels, showAddMatrix } from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SecretField,
	SenderAllowlistField,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";
import { MatrixAutoJoinField, MatrixEncryptionNotice, MatrixOwnershipField, MatrixPinFields } from "../MatrixFields";

const SIGN_IN_PATIENCE_MS = 120_000;

/** A sign-in that goes on in another tab of the browser. */
interface PendingSignIn {
	accountId: string;
	/** When the page stops looking for its channel. */
	until: number;
}

/** Outlives the dialog and the page, so that the list still shows the new channel to who comes back before it arrives. */
const pendingSignIn: Signal<PendingSignIn | null> = signal(null);

export function AddMatrixModal(): VNode {
	const errors = useFormErrors();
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
	/** This form waits for the sign-in. Closed, it no longer does. */
	const oidcWaiting = useSignal(false);
	const attempt = useRef(0);
	const otpSelfApprovalDraft = useSignal(true);
	const otpCooldownDraft = useSignal("300");
	const advancedConfigPatch = useSignal("");

	function stopWaiting(): void {
		attempt.current++;
		oidcWaiting.value = false;
	}

	useEffect(() => stopWaiting, []);

	function onSignedIn(): void {
		pendingSignIn.value = null;
		const openForAnother = showAddMatrix.value && !oidcWaiting.value;
		if (!openForAnother) {
			showAddMatrix.value = false;
			resetForm();
		}
		loadChannels();
	}

	const signIn = pendingSignIn.value;
	useEffect(() => {
		if (!signIn) return;
		const timer = setInterval(() => {
			if (Date.now() > signIn.until) {
				pendingSignIn.value = null;
				if (oidcWaiting.value) errors.refuse(t("channels:matrix.oidcTimedOut"));
				stopWaiting();
				return;
			}
			void fetchChannelStatus().then((res) => {
				const { payload } = (res ?? {}) as Partial<RpcResponse<{ channels?: Channel[] }>>;
				const arrived = payload?.channels?.some(
					(channel) => channel.account_id === signIn.accountId && channel.status === "connected",
				);
				if (arrived && pendingSignIn.value === signIn) onSignedIn();
			});
		}, 1000);
		return () => clearInterval(timer);
	}, [signIn]);

	function resetForm(): void {
		stopWaiting();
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
	}

	function onSubmit(): void {
		const authMode = normalizeMatrixAuthMode(authModeDraft.value);
		const credential = credentialDraft.value.trim();
		const homeserver = homeserverDraft.value.trim();
		const userId = userIdDraft.value.trim();
		if (!homeserver) {
			errors.blame("homeserver", t("channels:validation.homeserverRequired"));
			return;
		}
		const accountId = deriveMatrixAccountId({ userId, homeserver });
		const v = validateChannelFields(ChannelType.Matrix, accountId, credential, {
			matrixAuthMode: authMode,
			matrixUserId: userId,
		});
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
			const started = ++attempt.current;
			sendRpc("channels.oauth_start", {
				account_id: accountId,
				homeserver,
				redirect_uri: redirectUri,
				config: oidcConfig,
			}).then((res) => {
				const r = res as {
					ok?: boolean;
					payload?: { auth_url?: string };
					error?: RpcError;
				};
				saving.value = false;
				// Cancelled, or the page was left, before the server answered.
				if (attempt.current !== started) return;
				if (r?.ok && r.payload?.auth_url) {
					oidcWaiting.value = true;
					window.open(r.payload.auth_url, "_blank", "noopener");
					pendingSignIn.value = { accountId, until: Date.now() + SIGN_IN_PATIENCE_MS };
				} else {
					errors.refuse(failureReason(r?.error, t("common:errors.oidcStartFailed")));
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
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				showAddMatrix.value = false;
				resetForm();
				loadChannels();
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.matrixFailed")));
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
				stopWaiting();
			}}
			title={t("channels:matrix.connect")}
			submitLabel={submitLabel}
			busy={saving.value || oidcWaiting.value}
			errors={errors}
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
					stopWaiting();
				}}
				options={[
					{ value: "oidc", label: t("channels:matrix.authOidc") },
					{ value: "password", label: t("channels:matrix.authPassword") },
					{ value: "access_token", label: t("channels:matrix.authAccessToken") },
				]}
			/>
			<MatrixEncryptionNotice />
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
									t("channels:matrix.passwordOf")
								) : (
									<>
										{t("channels:matrix.tokenWhere")}{" "}
										<span className="font-code">{t("channels:matrix.tokenPath")}</span>.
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
			<PlacePolicyField type={ChannelType.Matrix} policy={roomPolicy} />
			<MentionModeField type={ChannelType.Matrix} policy={mentionMode} />
			<MatrixAutoJoinField policy={autoJoin} />
			<MatrixPinFields selfApproval={otpSelfApprovalDraft} cooldown={otpCooldownDraft} />
			<ChannelModelField model={addModel} account={addAccount} />
			<SenderAllowlistField type={ChannelType.Matrix} items={userAllowlistItems} />
			<AllowlistField
				label={t("channels:matrix.roomAllowlist")}
				items={roomAllowlistItems}
				example="!room:matrix.org"
				preserveAt
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
