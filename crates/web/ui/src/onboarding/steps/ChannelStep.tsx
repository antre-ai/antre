// ── Channel step (channel selection, complex forms) ───────────
//
// ChannelStep orchestrates channel type selection and delegates to
// per-channel form components. Simpler forms (Telegram, Discord, Nostr)
// live in channel-forms.tsx; complex forms below.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
	addChannel,
	buildTeamsEndpoint,
	defaultTeamsBaseUrl,
	deriveMatrixAccountId,
	generateWebhookSecretHex,
	MATRIX_DEFAULT_HOMESERVER,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	matrixEncryptionGuidance,
	matrixOwnershipModeGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
	parseChannelConfigPatch,
	validateChannelFields,
} from "../../channel-utils";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { CopyField } from "../../components/ui/CopyButton";
import { Disclosure } from "../../components/ui/Disclosure";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Field } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { Loading } from "../../components/ui/States";
import { Steps } from "../../components/ui/Steps";
import { TextAreaField } from "../../components/ui/Textarea";
import { onEvent } from "../../events";
import { get as getGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { WsEventName } from "../../types/ws-events";
import { ErrorPanel, Step, StepActions } from "../shared";
import type { ChannelFormProps } from "./channel-forms";
import {
	AdvancedConfigPatchField,
	ChannelStorageDetails,
	ChannelSuccess,
	ChannelTypeSelector,
	ConnectButton,
	DiscordForm,
	DmPolicyField,
	Guide,
	GuideText,
	NostrForm,
	SignalForm,
	TelegramForm,
	VERBATIM,
	VERBATIM_SECRET,
} from "./channel-forms";
import {
	fetchRemoteAccessStatus,
	type NgrokStatus,
	preferredPublicBaseUrl,
	type TailscaleStatus,
} from "./RemoteAccessStep";

// ── Matrix form ─────────────────────────────────────────────

function MatrixForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [homeserver, setHomeserver] = useState(MATRIX_DEFAULT_HOMESERVER);
	const [authMode, setAuthMode] = useState("password");
	const [userId, setUserId] = useState("");
	const [credential, setCredential] = useState("");
	const [deviceDisplayName, setDeviceDisplayName] = useState("");
	const [ownershipMode, setOwnershipMode] = useState("antre_owned");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [roomPolicy, setRoomPolicy] = useState("allowlist");
	const [mentionMode, setMentionMode] = useState("mention");
	const [autoJoin, setAutoJoin] = useState("always");
	const [otpSelfApproval, setOtpSelfApproval] = useState(true);
	const [otpCooldown, setOtpCooldown] = useState("300");
	const [userAllowlist, setUserAllowlist] = useState("");
	const [roomAllowlist, setRoomAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function splitLines(value: string): string[] {
		return value
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		const accountId = deriveMatrixAccountId({ userId, homeserver });
		const v = validateChannelFields("matrix", accountId, credential, {
			matrixAuthMode: authMode,
			matrixUserId: userId,
		});
		if (!v.valid) {
			setError(v.error);
			return;
		}
		if (!homeserver.trim()) {
			setError(t("channels:matrix.homeserverRequired"));
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const config: Record<string, unknown> = {
			homeserver: homeserver.trim(),
			ownership_mode:
				normalizeMatrixAuthMode(authMode) === "password" ? normalizeMatrixOwnershipMode(ownershipMode) : "user_managed",
			dm_policy: dmPolicy,
			room_policy: roomPolicy,
			mention_mode: mentionMode,
			auto_join: autoJoin,
			otp_self_approval: otpSelfApproval,
			otp_cooldown_secs: normalizeMatrixOtpCooldown(otpCooldown),
			user_allowlist: splitLines(userAllowlist),
			room_allowlist: splitLines(roomAllowlist),
		};
		if (normalizeMatrixAuthMode(authMode) === "password") {
			config.password = credential.trim();
		} else {
			config.access_token = credential.trim();
		}
		if (userId.trim()) config.user_id = userId.trim();
		if (deviceDisplayName.trim()) config.device_display_name = deviceDisplayName.trim();
		Object.assign(config, advancedPatch.value);
		(
			addChannel("matrix", accountId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId.trim(), "matrix");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:matrix.connectFailed"));
			}
		});
	}

	const usesPassword = authMode === "password";

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Guide
				title={t("channels:matrix.connectTitle")}
				steps={[
					<>
						<GuideText text={t("channels:matrix.stepHomeserverBefore")} />{" "}
						<span className="font-code">{MATRIX_DEFAULT_HOMESERVER}</span> {t("channels:matrix.stepHomeserverAfter")}
					</>,
					<GuideText text={t("channels:matrix.stepPassword")} />,
					<GuideText text={t("channels:matrix.stepAccountId")} />,
				]}
			/>
			<Notice tone="info" title={t("onboarding:channel.matrixEncryption")}>
				<Disclosure label={t("onboarding:channel.matrixEncryptionMore")}>
					<p>
						<RichText text={matrixEncryptionGuidance().replace(/`([^`]+)`/g, "<code>$1</code>")} />
					</p>
				</Disclosure>
			</Notice>
			<TextField
				{...VERBATIM}
				mono
				name="matrix_homeserver"
				label={t("channels:matrix.homeserverLabel")}
				value={homeserver}
				onInput={setHomeserver}
				placeholder={MATRIX_DEFAULT_HOMESERVER}
			/>
			<SelectField
				label={t("channels:matrix.authLabel")}
				hint={matrixAuthModeGuidance(authMode)}
				value={authMode}
				onChange={(mode) => setAuthMode(normalizeMatrixAuthMode(mode))}
				options={[
					{ value: "password", label: t("channels:matrix.authPassword") },
					{ value: "access_token", label: t("channels:matrix.authAccessToken") },
				]}
			/>
			{usesPassword ? (
				<Checkbox
					label={t("channels:matrix.ownAccount")}
					hint={matrixOwnershipModeGuidance(authMode, ownershipMode)}
					checked={normalizeMatrixOwnershipMode(ownershipMode) === "antre_owned"}
					onChange={(owned) => setOwnershipMode(owned ? "antre_owned" : "user_managed")}
				/>
			) : (
				<p className="text-small text-ink-muted">{matrixOwnershipModeGuidance(authMode, "user_managed")}</p>
			)}
			<TextField
				{...VERBATIM}
				mono
				name="matrix_user_id"
				label={usesPassword ? t("channels:matrix.userIdRequired") : t("channels:matrix.userIdOptional")}
				value={userId}
				onInput={setUserId}
				placeholder="@bot:example.com"
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				name="matrix_credential"
				label={matrixCredentialLabel(authMode)}
				value={credential}
				onInput={setCredential}
				placeholder={matrixCredentialPlaceholder(authMode)}
				hint={
					<>
						{usesPassword ? (
							t("channels:matrix.passwordHelp")
						) : (
							<>
								{t("channels:matrix.tokenWhere")}{" "}
								<span className="font-code">Settings -&gt; Help &amp; About -&gt; Advanced -&gt; Access Token</span>.{" "}
								{t("channels:matrix.tokenNoEncryption")}
							</>
						)}{" "}
						<ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
					</>
				}
			/>
			<TextField
				{...VERBATIM}
				name="matrix_device_display_name"
				label={t("channels:matrix.deviceName")}
				value={deviceDisplayName}
				onInput={setDeviceDisplayName}
				placeholder="Antre Matrix Bot"
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} recommended />
			<SelectField
				label={t("channels:matrix.roomPolicy")}
				value={roomPolicy}
				onChange={setRoomPolicy}
				options={[
					{ value: "allowlist", label: t("channels:matrix.roomAllowlistOnly") },
					{ value: "open", label: t("channels:matrix.roomOpen") },
					{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
				]}
			/>
			<SelectField
				label={t("channels:matrix.mentionMode")}
				value={mentionMode}
				onChange={setMentionMode}
				options={[
					{ value: "mention", label: t("channels:matrix.mustMention") },
					{ value: "always", label: t("channels:form.mentionModeAlways") },
					{ value: "none", label: t("channels:matrix.neverInRooms") },
				]}
			/>
			<SelectField
				label={t("channels:matrix.autoJoin")}
				value={autoJoin}
				onChange={setAutoJoin}
				options={[
					{ value: "always", label: t("channels:matrix.autoJoinAlways") },
					{ value: "allowlist", label: t("channels:matrix.autoJoinAllowlist") },
					{ value: "off", label: t("channels:matrix.autoJoinOff") },
				]}
			/>
			<SelectField
				label={t("channels:matrix.unknownDm")}
				value={otpSelfApproval ? "on" : "off"}
				onChange={(choice) => setOtpSelfApproval(choice !== "off")}
				options={[
					{ value: "on", label: t("channels:matrix.pinOn") },
					{ value: "off", label: t("channels:matrix.pinOff") },
				]}
			/>
			<TextField
				type="number"
				min="1"
				step="1"
				name="matrix_otp_cooldown_secs"
				label={t("channels:matrix.pinCooldown")}
				hint={t("channels:matrix.pinHint")}
				value={otpCooldown}
				onInput={setOtpCooldown}
			/>
			<TextAreaField
				label={t("channels:matrix.dmAllowlist")}
				rows={2}
				value={userAllowlist}
				onInput={setUserAllowlist}
				placeholder="@alice:example.com"
			/>
			<TextAreaField
				label={t("channels:matrix.roomAllowlist")}
				rows={2}
				value={roomAllowlist}
				onInput={setRoomAllowlist}
				placeholder="!room:example.com"
			/>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:matrix.connect")}</ConnectButton>
		</form>
	);
}

// ── WhatsApp form ───────────────────────────────────────────

function WhatsAppForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [accountId, setAccountId] = useState("");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [allowlist, setAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);
	const [pairingStarted, setPairingStarted] = useState(false);
	const [qrData, setQrData] = useState<string | null>(null);
	const [qrSvg, setQrSvg] = useState<string | null>(null);
	const [qrSvgUrl, setQrSvgUrl] = useState<string | null>(null);
	const [pairingError, setPairingError] = useState<string | null>(null);
	const unsubRef = useRef<(() => void) | null>(null);
	const hadQrRef = useRef(false);

	useEffect(() => {
		return () => {
			if (unsubRef.current) unsubRef.current();
		};
	}, []);

	useEffect(() => {
		if (!pairingStarted) return undefined;
		const id = accountId.trim() || "main";
		const timer = setInterval(async () => {
			try {
				const res = (await sendRpc("channels.status", {})) as {
					ok?: boolean;
					payload?: {
						channels?: Array<{
							type: string;
							account_id: string;
							status: string;
							extra?: { qr_data?: string; qr_svg?: string };
						}>;
					};
				};
				if (!res?.ok) return;
				const ch = (res.payload?.channels || []).find((c) => c.type === "whatsapp" && c.account_id === id);
				if (!ch) return;
				if (ch.status === "connected") {
					onConnected(id, "whatsapp");
					return;
				}
				if (hadQrRef.current && !ch.extra?.qr_data) {
					onConnected(id, "whatsapp");
					return;
				}
				if (ch.extra?.qr_data) {
					hadQrRef.current = true;
					setQrData(ch.extra.qr_data);
					if (ch.extra.qr_svg) setQrSvg(ch.extra.qr_svg);
				}
			} catch (_e) {
				/* ignore */
			}
		}, 2000);
		return () => clearInterval(timer);
	}, [pairingStarted]);

	useEffect(() => {
		if (!qrSvg) {
			setQrSvgUrl(null);
			return undefined;
		}
		let nextUrl: string | null = null;
		try {
			nextUrl = URL.createObjectURL(new Blob([qrSvg], { type: "image/svg+xml" }));
			setQrSvgUrl(nextUrl);
		} catch (_err) {
			setQrSvgUrl(null);
		}
		return () => {
			if (nextUrl) URL.revokeObjectURL(nextUrl);
		};
	}, [qrSvg]);

	function onStartPairing(e: Event): void {
		e.preventDefault();
		const id = accountId.trim() || "main";
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		setQrData(null);
		setQrSvg(null);
		setPairingError(null);
		if (unsubRef.current) unsubRef.current();
		unsubRef.current = onEvent(WsEventName.Channel, (p) => {
			if (p.account_id !== id) return;
			if (p.kind === "pairing_qr_code") {
				setQrData(p.qr_data as string);
				setQrSvg((p.qr_svg as string) || null);
			}
			if (p.kind === "pairing_complete") onConnected(id, "whatsapp");
			if (p.kind === "pairing_failed") setPairingError((p.reason as string) || t("channels:whatsapp.pairingFailed"));
		});
		const allowlistEntries = allowlist
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const config: Record<string, unknown> = { dm_policy: dmPolicy, allowlist: allowlistEntries };
		Object.assign(config, advancedPatch.value);
		(
			addChannel("whatsapp", id, config) as Promise<{ ok?: boolean; error?: { message?: string; detail?: string } }>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				setPairingStarted(true);
			} else {
				if (unsubRef.current) {
					unsubRef.current();
					unsubRef.current = null;
				}
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:whatsapp.startFailed"));
			}
		});
	}

	if (pairingStarted) {
		return (
			<div className="flex flex-col items-center gap-4 text-center">
				{pairingError ? (
					<ErrorPanel message={pairingError} />
				) : qrData ? (
					qrSvgUrl ? (
						<img src={qrSvgUrl} alt={t("channels:whatsapp.qrAlt")} className="size-[200px] rounded-corner-m" />
					) : (
						<div className="max-h-[180px] w-[200px] overflow-hidden break-all text-code-sm text-ink-muted">
							{qrData.substring(0, 200)}
						</div>
					)
				) : (
					<Loading label={t("channels:whatsapp.waitingQr")} />
				)}
				<p className="text-small text-ink">{t("channels:whatsapp.scanHint")}</p>
				<p className="text-caption text-ink-muted">{t("channels:whatsapp.onlyNew")}</p>
			</div>
		);
	}

	return (
		<form onSubmit={onStartPairing} className="flex flex-col gap-4">
			<Guide
				title={t("channels:whatsapp.linkTitle")}
				steps={[
					<GuideText text={t("channels:whatsapp.step1")} />,
					<GuideText text={t("channels:whatsapp.step2")} />,
					<GuideText text={t("channels:whatsapp.step3")} />,
				]}
			>
				<p className="mt-2">{t("channels:whatsapp.onlyNew")}</p>
			</Guide>
			<TextField
				{...VERBATIM}
				name="whatsapp_account_id"
				label={t("channels:whatsapp.accountIdOptional")}
				value={accountId}
				onInput={setAccountId}
				placeholder="main"
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} />
			<TextAreaField
				label={t("channels:whatsapp.allowlistOptional")}
				hint={t("channels:whatsapp.allowlistHint")}
				rows={2}
				value={allowlist}
				onInput={setAllowlist}
				placeholder={t("channels:whatsapp.allowlistPlaceholder")}
			/>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving} savingLabel={t("channels:whatsapp.starting")}>
				{t("channels:whatsapp.startPairing")}
			</ConnectButton>
		</form>
	);
}

// ── Slack form ──────────────────────────────────────────────

function SlackForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [accountId, setAccountId] = useState("");
	const [botToken, setBotToken] = useState("");
	const [connectionMode, setConnectionMode] = useState("socket_mode");
	const [appToken, setAppToken] = useState("");
	const [apiBaseUrl, setApiBaseUrl] = useState("");
	const [signingSecret, setSigningSecret] = useState("");
	const [streamMode, setStreamMode] = useState("edit_in_place");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [allowlist, setAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function onSubmit(e: Event): void {
		e.preventDefault();
		if (!accountId.trim()) {
			setError(t("channels:form.accountIdRequired"));
			return;
		}
		if (!botToken.trim()) {
			setError(t("channels:slack.botTokenRequired"));
			return;
		}
		if (connectionMode === "socket_mode" && !appToken.trim()) {
			setError(t("channels:slack.appTokenRequired"));
			return;
		}
		if (connectionMode === "events_api" && !signingSecret.trim()) {
			setError(t("channels:slack.signingSecretRequired"));
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const allowlistEntries = allowlist
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const config: Record<string, unknown> = {
			bot_token: botToken.trim(),
			connection_mode: connectionMode,
			dm_policy: dmPolicy,
			mention_mode: "mention",
			allowlist: allowlistEntries,
			stream_mode: streamMode,
		};
		if (connectionMode === "socket_mode") config.app_token = appToken.trim();
		if (connectionMode === "events_api") config.signing_secret = signingSecret.trim();
		if (apiBaseUrl.trim()) config.api_base_url = apiBaseUrl.trim();
		Object.assign(config, advancedPatch.value);
		if (config.stream_mode === "native") {
			config.thread_replies = true;
			config.rich_blocks = false;
		}
		(
			addChannel("slack", accountId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId.trim(), "slack");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:slack.connectFailed"));
			}
		});
	}

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Guide
				data-testid="slack-setup-guide"
				title={t("channels:slack.guideTitle")}
				steps={[
					<GuideText text={t("channels:slack.guide1")} href="https://api.slack.com/apps" />,
					<GuideText text={t("channels:slack.guide2")} />,
					<GuideText text={t("channels:slack.guide3")} />,
					<GuideText text={t("channels:slack.guide4")} />,
					<GuideText text={t("channels:slack.guide5")} />,
					<GuideText text={t("channels:slack.guide6")} />,
					<GuideText text={t("channels:slack.guide7")} />,
				]}
			/>
			<TextField
				{...VERBATIM}
				name="slack_account_id"
				label={t("channels:form.accountId")}
				value={accountId}
				onInput={setAccountId}
				placeholder={t("channels:slack.accountIdPlaceholder")}
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				mono
				name="slack_bot_token"
				label={t("channels:slack.botToken")}
				value={botToken}
				onInput={setBotToken}
				placeholder="xoxb-..."
			/>
			<SelectField
				label={t("channels:slack.connectionMode")}
				value={connectionMode}
				onChange={setConnectionMode}
				options={[
					{ value: "socket_mode", label: t("channels:slack.socketMode") },
					{ value: "events_api", label: t("channels:slack.eventsApi") },
				]}
			/>
			{connectionMode === "socket_mode" && (
				<TextField
					{...VERBATIM_SECRET}
					key="app-token"
					type="password"
					mono
					name="slack_app_token"
					label={t("channels:slack.appToken")}
					value={appToken}
					onInput={setAppToken}
					placeholder="xapp-..."
				/>
			)}
			{connectionMode === "events_api" && (
				<TextField
					{...VERBATIM_SECRET}
					key="signing-secret"
					type="password"
					mono
					name="slack_signing_secret"
					label={t("channels:slack.signingSecret")}
					value={signingSecret}
					onInput={setSigningSecret}
					placeholder={t("channels:slack.signingSecretPlaceholder")}
				/>
			)}
			<TextField
				{...VERBATIM}
				type="url"
				mono
				name="slack_api_base_url"
				label={t("channels:slack.apiBaseUrl")}
				hint={t("channels:slack.apiBaseUrlHint")}
				value={apiBaseUrl}
				onInput={setApiBaseUrl}
				placeholder="https://slack.com/api"
			/>
			<SelectField
				id="onboarding-slack-stream-mode"
				label={t("channels:slack.streaming")}
				hint={t("channels:slack.streamHint")}
				value={streamMode}
				onChange={setStreamMode}
				options={[
					{ value: "edit_in_place", label: t("channels:slack.streamEdit") },
					{ value: "native", label: t("channels:slack.streamNative") },
					{ value: "off", label: t("channels:slack.streamOff") },
				]}
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} recommended />
			<TextAreaField
				label={t("channels:slack.allowedUsers")}
				hint={t("channels:slack.allowedUsersHint")}
				rows={2}
				value={allowlist}
				onInput={setAllowlist}
				placeholder="slack_username"
			/>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:slack.connect")}</ConnectButton>
		</form>
	);
}

// ── Teams form ──────────────────────────────────────────────

function TeamsForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [appId, setAppId] = useState("");
	const [appPassword, setAppPassword] = useState("");
	const [webhookSecret, setWebhookSecret] = useState("");
	const [baseUrl, setBaseUrl] = useState(defaultTeamsBaseUrl());
	const [bootstrapEndpoint, setBootstrapEndpoint] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		const currentDefault = defaultTeamsBaseUrl();
		if (baseUrl !== currentDefault) return undefined;
		Promise.all([
			fetchRemoteAccessStatus("/api/ngrok/status", t("onboarding:remote.ngrokNotBuilt")),
			fetchRemoteAccessStatus("/api/tailscale/status", t("onboarding:remote.tailscaleNotBuilt")),
		]).then(([nextNgrokStatus, nextTailscaleStatus]) => {
			if (cancelled) return;
			const nextPublicBaseUrl = preferredPublicBaseUrl({
				ngrokStatus: nextNgrokStatus as NgrokStatus | null,
				tailscaleStatus: nextTailscaleStatus as TailscaleStatus | null,
			});
			if (nextPublicBaseUrl) setBaseUrl(nextPublicBaseUrl);
		});
		return () => {
			cancelled = true;
		};
	}, [baseUrl]);

	function onBootstrap(): void {
		const id = appId.trim();
		if (!id) {
			setError(t("channels:teams.appIdFirst"));
			return;
		}
		let secret = webhookSecret.trim();
		if (!secret) {
			secret = generateWebhookSecretHex();
			setWebhookSecret(secret);
		}
		const endpoint = buildTeamsEndpoint(baseUrl, id, secret);
		if (!endpoint) {
			setError(t("channels:teams.invalidBaseUrl"));
			return;
		}
		setBootstrapEndpoint(endpoint);
		setError(null);
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		const v = validateChannelFields("msteams", appId, appPassword);
		if (!v.valid) {
			setError(v.error);
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const config: Record<string, unknown> = {
			app_id: appId.trim(),
			app_password: appPassword.trim(),
			dm_policy: "allowlist",
			mention_mode: "mention",
			allowlist: [],
		};
		if (webhookSecret.trim()) config.webhook_secret = webhookSecret.trim();
		Object.assign(config, advancedPatch.value);
		(
			addChannel("msteams", appId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(appId.trim(), "msteams");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:form.connectFailed"));
			}
		});
	}

	const isLocalUrl =
		!baseUrl ||
		/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])/i.test(baseUrl) ||
		baseUrl === defaultTeamsBaseUrl();

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			{isLocalUrl && (
				<Notice tone="warn" title={t("channels:teams.publicUrlRequired")}>
					<RichText text={t("channels:teams.publicUrlHint")} />
				</Notice>
			)}
			<Notice tone="neutral" title={t("channels:teams.guideTitle")}>
				<div className="flex flex-col gap-2">
					<div className="text-label text-ink-strong">{t("channels:teams.optionA")}</div>
					<Steps
						steps={[
							<GuideText text={t("channels:teams.a1")} href="https://dev.teams.microsoft.com/bots" />,
							<GuideText text={t("channels:teams.a2")} />,
							<GuideText text={t("channels:teams.a3")} />,
							<GuideText text={t("channels:teams.a4")} />,
						]}
					/>
					<div className="text-label text-ink-strong">{t("channels:teams.optionB")}</div>
					<Steps
						steps={[
							<GuideText text={t("channels:teams.b1")} href="https://portal.azure.com/#create/Microsoft.AzureBot" />,
							<GuideText text={t("channels:teams.b2")} />,
							<GuideText text={t("channels:teams.b3")} />,
						]}
					/>
					<div>
						<RichText text={t("channels:teams.afterCreate")} />
					</div>
				</div>
			</Notice>
			<TextField
				{...VERBATIM}
				mono
				name="teams_app_id"
				label={t("channels:teams.appId")}
				value={appId}
				onInput={setAppId}
				placeholder={t("channels:teams.appIdPlaceholder")}
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				mono
				name="teams_app_password"
				label={t("channels:teams.appPassword")}
				value={appPassword}
				onInput={setAppPassword}
				placeholder={t("channels:teams.clientSecretPlaceholder")}
			/>
			<TextField
				mono
				label={
					<>
						{t("channels:teams.webhookSecret")}{" "}
						<span className="text-ink-muted">{t("channels:teams.webhookSecretHint")}</span>
					</>
				}
				value={webhookSecret}
				onInput={setWebhookSecret}
				placeholder={t("channels:teams.autoGenerate")}
			/>
			<TextField
				mono
				label={
					<>
						{t("channels:teams.publicBaseUrl")}{" "}
						<span className="text-ink-muted">{t("channels:teams.publicBaseUrlHint")}</span>
					</>
				}
				hint={isLocalUrl ? <span className="text-state-warn">{t("channels:teams.localAddress")}</span> : undefined}
				value={baseUrl}
				onInput={setBaseUrl}
				placeholder="https://bot.example.com"
			/>
			<Actions>
				<Button onClick={onBootstrap}>{t("channels:teams.generateEndpoint")}</Button>
			</Actions>
			{bootstrapEndpoint && (
				<Field label={t("onboarding:channel.endpoint")} hint={t("onboarding:channel.endpointHint")}>
					<CopyField label={t("onboarding:channel.endpoint")} value={bootstrapEndpoint} />
				</Field>
			)}
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:teams.connect")}</ConnectButton>
		</form>
	);
}

// ── ChannelStep ─────────────────────────────────────────────

export function ChannelStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }): VNode {
	const offeredList = (getGon("channels_offered") as string[] | null) || [
		"telegram",
		"whatsapp",
		"discord",
		"slack",
		"matrix",
	];
	const offered = new Set(offeredList);
	const singleType = offeredList.length === 1 ? offeredList[0] : null;

	const [phase, setPhase] = useState<"select" | "form" | "success">(singleType ? "form" : "select");
	const [selectedType, setSelectedType] = useState<string | null>(singleType);
	const [connectedName, setConnectedName] = useState("");
	const [connectedType, setConnectedType] = useState<string | null>(null);
	const [channelError, setChannelError] = useState<string | null>(null);

	function onSelectType(type: string): void {
		setSelectedType(type);
		setPhase("form");
		setChannelError(null);
	}
	function onConnected(name: string, type: string): void {
		setConnectedName(name);
		setConnectedType(type);
		setPhase("success");
		setChannelError(null);
	}
	function onAnother(): void {
		if (singleType) {
			setPhase("form");
			setChannelError(null);
		} else {
			setPhase("select");
			setSelectedType(null);
			setChannelError(null);
		}
	}

	const showBackSelector = phase === "form" && !singleType;

	return (
		<Step
			key={`${phase}/${selectedType}`}
			title={t("onboarding:channel.title")}
			description={t("onboarding:channel.description")}
		>
			{phase === "select" && <ChannelTypeSelector onSelect={onSelectType} offered={offered} />}
			{phase === "form" && selectedType === "telegram" && (
				<TelegramForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "whatsapp" && (
				<WhatsAppForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "msteams" && (
				<TeamsForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "discord" && (
				<DiscordForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "slack" && (
				<SlackForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "matrix" && (
				<MatrixForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "nostr" && (
				<NostrForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "form" && selectedType === "signal" && (
				<SignalForm onConnected={onConnected} error={channelError} setError={setChannelError} />
			)}
			{phase === "success" && connectedType && (
				<ChannelSuccess channelName={connectedName} channelType={connectedType} onAnother={onAnother} />
			)}
			<ChannelStorageDetails />
			<StepActions
				onBack={showBackSelector ? () => setPhase("select") : onBack}
				onSkip={phase === "success" ? null : onNext}
			>
				{phase === "success" && (
					<Button variant="primary" size="lg" onClick={onNext}>
						{t("common:actions.continue")}
					</Button>
				)}
			</StepActions>
		</Step>
	);
}
