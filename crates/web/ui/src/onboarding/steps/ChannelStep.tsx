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
import { onEvent } from "../../events";
import { get as getGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { targetChecked, targetValue } from "../../typed-events";
import { WsEventName } from "../../types/ws-events";
import { copyToClipboard } from "../../ui";
import { ErrorPanel } from "../shared";
import type { ChannelFormProps } from "./channel-forms";
import {
	AdvancedConfigPatchField,
	ChannelStorageNotice,
	ChannelSuccess,
	ChannelTypeSelector,
	DiscordForm,
	NostrForm,
	SignalForm,
	TelegramForm,
} from "./channel-forms";
import {
	fetchRemoteAccessStatus,
	type NgrokStatus,
	preferredPublicBaseUrl,
	type TailscaleStatus,
} from "./RemoteAccessStep";

// ── Matrix form ─────────────────────────────────────────────

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Matrix form has many fields for all auth/policy/encryption combinations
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

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:matrix.connectTitle")}</span>
				<span>
					{t("channels:matrix.stepHomeserverBefore")} <span className="font-mono">{MATRIX_DEFAULT_HOMESERVER}</span>{" "}
					{t("channels:matrix.stepHomeserverAfter")}
				</span>
				<span>{t("channels:matrix.stepPassword")}</span>
				<span>{t("channels:matrix.stepAccountId")}</span>
			</div>
			<div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-100 flex flex-col gap-1">
				<span className="font-medium text-emerald-50">{t("channels:matrix.encryptedNeedsPassword")}</span>
				<span>{matrixEncryptionGuidance()}</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.homeserverLabel")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={homeserver}
					onInput={(e) => setHomeserver(targetValue(e))}
					placeholder={MATRIX_DEFAULT_HOMESERVER}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="matrix_homeserver"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.authLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={authMode}
					onChange={(e) => setAuthMode(normalizeMatrixAuthMode(targetValue(e)))}
				>
					<option value="password">{t("channels:matrix.authPassword")}</option>
					<option value="access_token">{t("channels:matrix.authAccessToken")}</option>
				</select>
				<div className="text-xs text-[var(--muted)] mt-1">{matrixAuthModeGuidance(authMode)}</div>
			</div>
			{authMode === "password" ? (
				<label className="flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3">
					<input
						type="checkbox"
						aria-label={t("channels:matrix.ownAccount")}
						checked={normalizeMatrixOwnershipMode(ownershipMode) === "antre_owned"}
						onChange={(e) => setOwnershipMode(targetChecked(e) ? "antre_owned" : "user_managed")}
					/>
					<span className="flex flex-col gap-1">
						<span className="text-xs font-medium text-[var(--text-strong)]">{t("channels:matrix.ownAccount")}</span>
						<span className="text-xs text-[var(--muted)]">{matrixOwnershipModeGuidance(authMode, ownershipMode)}</span>
					</span>
				</label>
			) : (
				<div className="text-xs text-[var(--muted)]">{matrixOwnershipModeGuidance(authMode, "user_managed")}</div>
			)}
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">
					{authMode === "password" ? t("channels:matrix.userIdRequired") : t("channels:matrix.userIdOptional")}
				</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={userId}
					onInput={(e) => setUserId(targetValue(e))}
					placeholder="@bot:example.com"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="matrix_user_id"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{matrixCredentialLabel(authMode)}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={credential}
					onInput={(e) => setCredential(targetValue(e))}
					placeholder={matrixCredentialPlaceholder(authMode)}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="matrix_credential"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">
					{authMode === "password" ? (
						t("channels:matrix.passwordHelp")
					) : (
						<>
							{t("channels:matrix.tokenWhere")}{" "}
							<span className="font-mono">Settings -&gt; Help &amp; About -&gt; Advanced -&gt; Access Token</span>.
							{t("channels:matrix.tokenNoEncryption")}
						</>
					)}{" "}
					<a href={MATRIX_DOCS_URL} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
						{t("channels:matrix.setupDocs")}
					</a>
				</div>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.deviceName")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={deviceDisplayName}
					onInput={(e) => setDeviceDisplayName(targetValue(e))}
					placeholder="Antre Matrix Bot"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="matrix_device_display_name"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={dmPolicy}
					onChange={(e) => setDmPolicy(targetValue(e))}
				>
					<option value="allowlist">{t("channels:form.dmAllowlistRecommended")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.roomPolicy")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={roomPolicy}
					onChange={(e) => setRoomPolicy(targetValue(e))}
				>
					<option value="allowlist">{t("channels:matrix.roomAllowlistOnly")}</option>
					<option value="open">{t("channels:matrix.roomOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.mentionMode")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={mentionMode}
					onChange={(e) => setMentionMode(targetValue(e))}
				>
					<option value="mention">{t("channels:matrix.mustMention")}</option>
					<option value="always">{t("channels:form.mentionModeAlways")}</option>
					<option value="none">{t("channels:matrix.neverInRooms")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.autoJoin")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={autoJoin}
					onChange={(e) => setAutoJoin(targetValue(e))}
				>
					<option value="always">{t("channels:matrix.autoJoinAlways")}</option>
					<option value="allowlist">{t("channels:matrix.autoJoinAllowlist")}</option>
					<option value="off">{t("channels:matrix.autoJoinOff")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.unknownDm")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={otpSelfApproval ? "on" : "off"}
					onChange={(e) => setOtpSelfApproval(targetValue(e) !== "off")}
				>
					<option value="on">{t("channels:matrix.pinOn")}</option>
					<option value="off">{t("channels:matrix.pinOff")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.pinCooldown")}</label>
				<input
					type="number"
					min="1"
					step="1"
					className="provider-key-input w-full"
					value={otpCooldown}
					onInput={(e) => setOtpCooldown(targetValue(e))}
					name="matrix_otp_cooldown_secs"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:matrix.pinHint")}</div>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.dmAllowlist")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={userAllowlist}
					onInput={(e) => setUserAllowlist(targetValue(e))}
					placeholder="@alice:example.com"
					style="resize:vertical;font-family:var(--font-body);"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:matrix.roomAllowlist")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={roomAllowlist}
					onInput={(e) => setRoomAllowlist(targetValue(e))}
					placeholder="!room:example.com"
					style="resize:vertical;font-family:var(--font-body);"
				/>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:matrix.connect")}
			</button>
		</form>
	);
}

// ── WhatsApp form ───────────────────────────────────────────

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: WhatsApp pairing handles QR lifecycle, event subscriptions, and polling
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
			<div className="flex flex-col gap-4 items-center">
				{pairingError ? (
					<ErrorPanel message={pairingError} />
				) : qrData ? (
					<div
						className="rounded-lg bg-white p-3"
						style="width:200px;height:200px;display:flex;align-items:center;justify-content:center;"
					>
						{qrSvgUrl ? (
							<img src={qrSvgUrl} alt={t("channels:whatsapp.qrAlt")} style="width:100%;height:100%;display:block;" />
						) : (
							<div className="text-center text-xs text-gray-600">
								<div style="font-family:monospace;font-size:9px;word-break:break-all;max-height:180px;overflow:hidden;">
									{qrData.substring(0, 200)}
								</div>
							</div>
						)}
					</div>
				) : (
					<div className="text-sm text-[var(--muted)]">{t("channels:whatsapp.waitingQr")}</div>
				)}
				<div className="text-xs text-[var(--muted)] text-center">{t("channels:whatsapp.scanHint")}</div>
				<div className="text-xs text-[var(--muted)] text-center italic">{t("channels:whatsapp.onlyNew")}</div>
			</div>
		);
	}

	return (
		<form onSubmit={onStartPairing} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:whatsapp.linkTitle")}</span>
				<span>{t("channels:whatsapp.step1")}</span>
				<span>{t("channels:whatsapp.step2")}</span>
				<span>{t("channels:whatsapp.step3")}</span>
				<span className="mt-1 italic">{t("channels:whatsapp.onlyNew")}</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:whatsapp.accountIdOptional")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={accountId}
					onInput={(e) => setAccountId(targetValue(e))}
					placeholder="main"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="whatsapp_account_id"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={dmPolicy}
					onChange={(e) => setDmPolicy(targetValue(e))}
				>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:whatsapp.allowlistOptional")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder={t("channels:whatsapp.allowlistPlaceholder")}
					style="resize:vertical;font-family:var(--font-body);"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:whatsapp.allowlistHint")}</div>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("channels:whatsapp.starting") : t("channels:whatsapp.startPairing")}
			</button>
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
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div
				className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1"
				data-testid="slack-setup-guide"
			>
				<span className="font-medium text-[var(--text-strong)]">{t("channels:slack.guideTitle")}</span>
				<span>
					<RichText
						text={t("channels:slack.guide1")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://api.slack.com/apps"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] underline"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<span>
					<RichText
						text={t("channels:slack.guide2")}
						tags={{
							code: (children, key) => (
								<code key={key} className="text-[var(--accent)]">
									{children}
								</code>
							),
						}}
					/>
				</span>
				<span>
					<RichText
						text={t("channels:slack.guide3")}
						tags={{
							code: (children, key) => (
								<code key={key} className="text-[var(--accent)]">
									{children}
								</code>
							),
						}}
					/>
				</span>
				<span>
					<RichText
						text={t("channels:slack.guide4")}
						tags={{
							code: (children, key) => (
								<code key={key} className="text-[var(--accent)]">
									{children}
								</code>
							),
						}}
					/>
				</span>
				<span>{t("channels:slack.guide5")}</span>
				<span>
					<RichText
						text={t("channels:slack.guide6")}
						tags={{
							code: (children, key) => (
								<code key={key} className="text-[var(--accent)]">
									{children}
								</code>
							),
						}}
					/>
				</span>
				<span>
					<RichText
						text={t("channels:slack.guide7")}
						tags={{
							code: (children, key) => (
								<code key={key} className="text-[var(--accent)]">
									{children}
								</code>
							),
						}}
					/>
				</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.accountId")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={accountId}
					onInput={(e) => setAccountId(targetValue(e))}
					placeholder={t("channels:slack.accountIdPlaceholder")}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="slack_account_id"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.botToken")}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={botToken}
					onInput={(e) => setBotToken(targetValue(e))}
					placeholder="xoxb-..."
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="slack_bot_token"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.connectionMode")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={connectionMode}
					onChange={(e) => setConnectionMode(targetValue(e))}
				>
					<option value="socket_mode">{t("channels:slack.socketMode")}</option>
					<option value="events_api">{t("channels:slack.eventsApi")}</option>
				</select>
			</div>
			{connectionMode === "socket_mode" && (
				<div>
					<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.appToken")}</label>
					<input
						type="password"
						className="provider-key-input w-full"
						value={appToken}
						onInput={(e) => setAppToken(targetValue(e))}
						placeholder="xapp-..."
						autoComplete="new-password"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						name="slack_app_token"
					/>
				</div>
			)}
			{connectionMode === "events_api" && (
				<div>
					<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.signingSecret")}</label>
					<input
						type="password"
						className="provider-key-input w-full"
						value={signingSecret}
						onInput={(e) => setSigningSecret(targetValue(e))}
						placeholder={t("channels:slack.signingSecretPlaceholder")}
						autoComplete="new-password"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						name="slack_signing_secret"
					/>
				</div>
			)}
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.apiBaseUrl")}</label>
				<input
					type="url"
					className="provider-key-input w-full"
					value={apiBaseUrl}
					onInput={(e) => setApiBaseUrl(targetValue(e))}
					placeholder="https://slack.com/api"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="slack_api_base_url"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:slack.apiBaseUrlHint")}</div>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block" htmlFor="onboarding-slack-stream-mode">
					{t("channels:slack.streaming")}
				</label>
				<select
					id="onboarding-slack-stream-mode"
					className="provider-key-input w-full cursor-pointer"
					value={streamMode}
					onChange={(e) => setStreamMode(targetValue(e))}
					aria-label={t("channels:slack.streaming")}
				>
					<option value="edit_in_place">{t("channels:slack.streamEdit")}</option>
					<option value="native">{t("channels:slack.streamNative")}</option>
					<option value="off">{t("channels:slack.streamOff")}</option>
				</select>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:slack.streamHint")}</div>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={dmPolicy}
					onChange={(e) => setDmPolicy(targetValue(e))}
				>
					<option value="allowlist">{t("channels:form.dmAllowlistRecommended")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:slack.allowedUsers")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder="slack_username"
					style="resize:vertical;font-family:var(--font-body);"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:slack.allowedUsersHint")}</div>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:slack.connect")}
			</button>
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
			fetchRemoteAccessStatus("/api/ngrok/status", "ngrok feature is not enabled in this build."),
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

	function onCopyEndpoint(): void {
		if (!bootstrapEndpoint) return;
		copyToClipboard(bootstrapEndpoint, t("channels:validation.endpointCopiedShort"));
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
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			{isLocalUrl && (
				<div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs flex flex-col gap-1">
					<span className="font-medium text-[var(--text-strong)]">{t("channels:teams.publicUrlRequired")}</span>
					<span className="text-[var(--muted)]">
						<RichText text={t("channels:teams.publicUrlHint")} />
					</span>
				</div>
			)}
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-2">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:teams.guideTitle")}</span>
				<span className="font-medium text-[var(--text-strong)] text-[10px] opacity-70">
					{t("channels:teams.optionA")}
				</span>
				<span>
					<RichText
						text={t("channels:teams.a1")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://dev.teams.microsoft.com/bots"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] underline"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<span>
					<RichText text={t("channels:teams.a2")} />
				</span>
				<span>
					<RichText text={t("channels:teams.a3")} />
				</span>
				<span>
					<RichText text={t("channels:teams.a4")} />
				</span>
				<span className="font-medium text-[var(--text-strong)] text-[10px] opacity-70 mt-1">
					{t("channels:teams.optionB")}
				</span>
				<span>
					<RichText
						text={t("channels:teams.b1")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://portal.azure.com/#create/Microsoft.AzureBot"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] underline"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<span>
					<RichText text={t("channels:teams.b2")} />
				</span>
				<span>
					<RichText text={t("channels:teams.b3")} />
				</span>
				<span className="mt-1">
					<RichText text={t("channels:teams.afterCreate")} />
				</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:teams.appId")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={appId}
					onInput={(e) => setAppId(targetValue(e))}
					placeholder={t("channels:teams.appIdPlaceholder")}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="teams_app_id"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:teams.appPassword")}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={appPassword}
					onInput={(e) => setAppPassword(targetValue(e))}
					placeholder={t("channels:teams.clientSecretPlaceholder")}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="teams_app_password"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">
					{t("channels:teams.webhookSecret")}{" "}
					<span className="opacity-60">{t("channels:teams.webhookSecretHint")}</span>
				</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={webhookSecret}
					onInput={(e) => setWebhookSecret(targetValue(e))}
					placeholder={t("channels:teams.autoGenerate")}
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">
					{t("channels:teams.publicBaseUrl")}{" "}
					<span className="opacity-60">{t("channels:teams.publicBaseUrlHint")}</span>
				</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={baseUrl}
					onInput={(e) => setBaseUrl(targetValue(e))}
					placeholder="https://bot.example.com"
				/>
				{isLocalUrl && <div className="text-[10px] text-amber-600 mt-1">{t("channels:teams.localAddress")}</div>}
			</div>
			<div className="flex gap-2">
				<button type="button" className="provider-btn provider-btn-sm provider-btn-secondary" onClick={onBootstrap}>
					{t("channels:teams.generateEndpoint")}
				</button>
				{bootstrapEndpoint && (
					<button
						type="button"
						className="provider-btn provider-btn-sm provider-btn-secondary"
						onClick={onCopyEndpoint}
					>
						{t("common:actions.copy")}
					</button>
				)}
			</div>
			{bootstrapEndpoint && (
				<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-2">
					<div className="text-xs text-[var(--muted)] mb-1">{t("channels:teams.endpointHint")}</div>
					<code className="text-xs block break-all select-all">{bootstrapEndpoint}</code>
				</div>
			)}
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:teams.connect")}
			</button>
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
		<div className="flex flex-col gap-4">
			<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("onboarding:channel.title")}</h2>
			<p className="text-xs text-[var(--muted)] leading-relaxed">{t("onboarding:channel.description")}</p>
			<ChannelStorageNotice />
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
			<div className="flex flex-wrap items-center gap-3 mt-1">
				<button
					type="button"
					className="provider-btn provider-btn-secondary"
					onClick={showBackSelector ? () => setPhase("select") : onBack}
				>
					{t("common:actions.back")}
				</button>
				{phase === "success" && (
					<button type="button" className="provider-btn" onClick={onNext}>
						{t("common:actions.continue")}
					</button>
				)}
				<button
					type="button"
					className="text-xs text-[var(--muted)] cursor-pointer bg-transparent border-none underline"
					onClick={onNext}
				>
					{t("common:actions.skip")}
				</button>
			</div>
		</div>
	);
}
