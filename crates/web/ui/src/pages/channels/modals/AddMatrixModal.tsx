// ── Add Matrix modal ─────────────────────────────────────────

import { type Signal, signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";

import {
	deriveMatrixAccountId,
	fetchChannelStatus,
	MATRIX_DEFAULT_HOMESERVER,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialError,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
} from "../../../channel-utils";
import { RichText } from "../../../components/RichText";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { SelectField } from "../../../components/ui/Select";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { ChannelType, type RpcResponse } from "../../../types";
import {
	type Channel,
	type ChannelConfig,
	ConnectionModeHint,
	finishDialog,
	loadChannels,
	openDialog,
} from "../../ChannelsPage";
import { GuideSteps } from "../ChannelDialog";
import {
	AllowlistField,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SecretField,
	SenderAllowlistField,
} from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";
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
	const form = useChannelForm(ChannelType.Matrix);
	const dmPolicy = useSignal("allowlist");
	const roomPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const autoJoin = useSignal("always");
	const userAllowlistItems = useSignal<string[]>([]);
	const roomAllowlistItems = useSignal<string[]>([]);
	const homeserverDraft = useSignal(MATRIX_DEFAULT_HOMESERVER);
	const authModeDraft = useSignal("oidc");
	const authMode = authModeDraft.value;
	const userIdDraft = useSignal("");
	const credentialDraft = useSignal("");
	const deviceDisplayNameDraft = useSignal("");
	const ownershipModeDraft = useSignal("antre_owned");
	/** This form waits for the sign-in. Closed, it no longer does. */
	const oidcWaiting = useSignal(false);
	const attempt = useRef(0);
	const otpSelfApprovalDraft = useSignal(true);
	const otpCooldownDraft = useSignal("300");

	function stopWaiting(): void {
		attempt.current++;
		oidcWaiting.value = false;
	}

	useEffect(() => stopWaiting, []);

	function onSignedIn(): void {
		pendingSignIn.value = null;
		const openForAnother = openDialog.value === ChannelType.Matrix && !oidcWaiting.value;
		if (openForAnother) loadChannels();
		else finishDialog(ChannelType.Matrix);
	}

	const signIn = pendingSignIn.value;
	useEffect(() => {
		if (!signIn) return;
		const timer = setInterval(() => {
			if (Date.now() > signIn.until) {
				pendingSignIn.value = null;
				if (oidcWaiting.value) form.errors.refuse(t("channels:matrix.oidcTimedOut"));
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

	async function startSignIn(accountId: string, config: ChannelConfig): Promise<void> {
		const started = ++attempt.current;
		form.saving.value = true;
		const res = await sendRpc<{ auth_url?: string }>("channels.oauth_start", {
			account_id: accountId,
			homeserver: config.homeserver,
			redirect_uri: `${window.location.origin}/auth/callback`,
			config: form.settings(config),
		});
		form.saving.value = false;
		// Cancelled, or the page was left, before the server answered.
		if (attempt.current !== started) return;
		if (res?.ok && res.payload?.auth_url) {
			oidcWaiting.value = true;
			window.open(res.payload.auth_url, "_blank", "noopener");
			pendingSignIn.value = { accountId, until: Date.now() + SIGN_IN_PATIENCE_MS };
		} else {
			form.errors.refuse(reasonOf(res?.error, t("common:errors.oidcStartFailed")));
		}
	}

	function onSubmit(): void {
		const credential = credentialDraft.value.trim();
		const homeserver = homeserverDraft.value.trim();
		const userId = userIdDraft.value.trim();
		const byPassword = authMode === "password";
		const wrong = {
			homeserver: required(homeserver, t("channels:matrix.homeserverRequired")),
			userId: byPassword ? required(userId, t("channels:matrix.userIdRequiredForPassword")) : null,
			credential: authMode === "oidc" ? null : required(credential, matrixCredentialError(authMode)),
		};
		if (!form.check(wrong)) return;
		const accountId = deriveMatrixAccountId({ userId, homeserver });
		const config: ChannelConfig = {
			homeserver,
			ownership_mode:
				authMode === "access_token" ? "user_managed" : normalizeMatrixOwnershipMode(ownershipModeDraft.value),
			dm_policy: dmPolicy.value,
			room_policy: roomPolicy.value,
			mention_mode: mentionMode.value,
			auto_join: autoJoin.value,
			user_allowlist: userAllowlistItems.value,
			room_allowlist: roomAllowlistItems.value,
			otp_self_approval: otpSelfApprovalDraft.value,
			otp_cooldown_secs: normalizeMatrixOtpCooldown(otpCooldownDraft.value),
		};
		if (deviceDisplayNameDraft.value.trim()) config.device_display_name = deviceDisplayNameDraft.value.trim();
		if (authMode === "oidc") {
			void startSignIn(accountId, config);
			return;
		}
		if (byPassword) config.password = credential;
		else config.access_token = credential;
		if (userId) config.user_id = userId;
		void form.connect(accountId, config).then((connected) => {
			if (connected) finishDialog(ChannelType.Matrix);
		});
	}

	const signInLabel =
		authMode === "oidc"
			? t(oidcWaiting.value ? "channels:matrix.waitingOidc" : "channels:matrix.authOidcBtn")
			: undefined;

	return (
		<ConnectDialog
			type={ChannelType.Matrix}
			title={t("channels:matrix.connect")}
			form={form}
			submitLabel={signInLabel}
			waiting={oidcWaiting.value}
			onClose={stopWaiting}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:matrix.connectTitle")}>
				<GuideSteps
					steps={[
						t("channels:matrix.stepHomeserver", { url: MATRIX_DEFAULT_HOMESERVER }),
						t("channels:matrix.stepOidc"),
						t("channels:matrix.stepAccountId"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Matrix} />
			<DraftField
				label={t("channels:matrix.homeserverLabel")}
				data-field="homeserver"
				required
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
						label={t(authMode === "password" ? "channels:matrix.userId" : "channels:matrix.userIdOptional")}
						data-field="userId"
						required={authMode === "password"}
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
									<RichText text={t("channels:matrix.tokenWhere")} />
								)}{" "}
								<ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
							</>
						}
						data-field="credential"
						required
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
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={ChannelType.Matrix} items={userAllowlistItems} />
			<AllowlistField
				label={t("channels:matrix.roomAllowlist")}
				items={roomAllowlistItems}
				example="!room:matrix.org"
				preserveAt
			/>
		</ConnectDialog>
	);
}
