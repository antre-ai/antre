// ── Channel step (channel selection, complex forms) ───────────
//
// ChannelStep orchestrates channel type selection and delegates to
// per-channel form components. Simpler forms (Telegram, Discord, Nostr)
// live in channel-forms.tsx; complex forms below.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	buildTeamsEndpoint,
	defaultTeamsBaseUrl,
	deriveMatrixAccountId,
	generateWebhookSecretHex,
	MATRIX_DEFAULT_HOMESERVER,
	MATRIX_DOCS_URL,
	matrixAuthModeGuidance,
	matrixCredentialError,
	matrixCredentialLabel,
	matrixCredentialPlaceholder,
	matrixOwnershipModeGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOtpCooldown,
	normalizeMatrixOwnershipMode,
} from "../../channel-utils";
import { REMOVAL_TIMEOUT_MS } from "../../components/RemovalNotices";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { CopyField } from "../../components/ui/CopyButton";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { RetryNotice } from "../../components/ui/Failures";
import { Field } from "../../components/ui/Field";
import { focusNext } from "../../components/ui/kept-focus";
import { Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { onEvent } from "../../events";
import { get as getGon } from "../../gon";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { Channel, ChannelConfig } from "../../pages/ChannelsPage";
import { GuideSteps } from "../../pages/channels/ChannelDialog";
import {
	ChoiceField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SecretField,
} from "../../pages/channels/ChannelFields";
import { entriesOf, required, useChannelForm } from "../../pages/channels/channel-form";
import { MatrixEncryptionDetails } from "../../pages/channels/MatrixFields";
import { PairingCode } from "../../pages/channels/PairingCode";
import { publicAddress, useCloudflare, useNgrok, useTailscale } from "../../pages/sections/remote/remote-status";
import { reasonOf } from "../../refusal";
import { ChannelType } from "../../types";
import { WsEventName } from "../../types/ws-events";
import { Step, StepActions } from "../shared";
import type { ChannelFormProps } from "./channel-forms";
import {
	ChannelFormFrame,
	ChannelStorageDetails,
	ChannelSuccess,
	ChannelTypeSelector,
	DiscordForm,
	Guide,
	ListArea,
	NostrForm,
	SignalForm,
	TelegramForm,
	VERBATIM,
} from "./channel-forms";

const PAIRING_ID = "whatsapp-pairing";

// ── Matrix form ─────────────────────────────────────────────

function MatrixForm({ onConnected }: ChannelFormProps): VNode {
	const homeserver = useSignal(MATRIX_DEFAULT_HOMESERVER);
	const authDraft = useSignal("password");
	const authMode = authDraft.value;
	const userId = useSignal("");
	const credential = useSignal("");
	const deviceDisplayName = useSignal("");
	const ownershipMode = useSignal("antre_owned");
	const dmPolicy = useSignal("allowlist");
	const roomPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const autoJoin = useSignal("always");
	const otpSelfApproval = useSignal(true);
	const otpCooldown = useSignal("300");
	const userAllowlist = useSignal("");
	const roomAllowlist = useSignal("");
	const form = useChannelForm(ChannelType.Matrix);

	const usesPassword = authMode === "password";

	function onSubmit(): void {
		const user = userId.value.trim();
		const wrong = {
			matrix_homeserver: required(homeserver.value, t("channels:matrix.homeserverRequired")),
			matrix_user_id: usesPassword ? required(user, t("channels:matrix.userIdRequiredForPassword")) : null,
			matrix_credential: required(credential.value, matrixCredentialError(authMode)),
		};
		if (!form.check(wrong)) return;
		const id = deriveMatrixAccountId({ userId: user, homeserver: homeserver.value });
		const config: ChannelConfig = {
			homeserver: homeserver.value.trim(),
			ownership_mode: usesPassword ? normalizeMatrixOwnershipMode(ownershipMode.value) : "user_managed",
			dm_policy: dmPolicy.value,
			room_policy: roomPolicy.value,
			mention_mode: mentionMode.value,
			auto_join: autoJoin.value,
			otp_self_approval: otpSelfApproval.value,
			otp_cooldown_secs: normalizeMatrixOtpCooldown(otpCooldown.value),
			user_allowlist: entriesOf(userAllowlist.value),
			room_allowlist: entriesOf(roomAllowlist.value),
		};
		if (usesPassword) config.password = credential.value.trim();
		else config.access_token = credential.value.trim();
		if (user) config.user_id = user;
		if (deviceDisplayName.value.trim()) config.device_display_name = deviceDisplayName.value.trim();
		void form.connect(id, config).then((connected) => {
			if (connected) onConnected(id, ChannelType.Matrix);
		});
	}

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:matrix.connect")}>
			<Guide
				title={t("channels:matrix.connectTitle")}
				steps={[
					t("channels:matrix.stepHomeserver", { url: MATRIX_DEFAULT_HOMESERVER }),
					t("channels:matrix.stepPassword"),
					t("channels:matrix.stepAccountId"),
				]}
			/>
			<Notice tone="info" title={t("onboarding:channel.matrixEncryption")}>
				<p>{t("onboarding:channel.matrixOidcLater")}</p>
				<MatrixEncryptionDetails />
			</Notice>
			<DraftField
				{...VERBATIM}
				mono
				name="matrix_homeserver"
				required
				label={t("channels:matrix.homeserverLabel")}
				draft={homeserver}
				placeholder={MATRIX_DEFAULT_HOMESERVER}
			/>
			<SelectField
				label={t("channels:matrix.authLabel")}
				hint={matrixAuthModeGuidance(authMode)}
				value={authMode}
				onChange={(mode) => {
					authDraft.value = normalizeMatrixAuthMode(mode);
				}}
				options={[
					{ value: "password", label: t("channels:matrix.authPassword") },
					{ value: "access_token", label: t("channels:matrix.authAccessToken") },
				]}
			/>
			{usesPassword ? (
				<Checkbox
					label={t("channels:matrix.ownAccount")}
					hint={matrixOwnershipModeGuidance(authMode, ownershipMode.value)}
					checked={normalizeMatrixOwnershipMode(ownershipMode.value) === "antre_owned"}
					onChange={(owned) => {
						ownershipMode.value = owned ? "antre_owned" : "user_managed";
					}}
				/>
			) : (
				<p className="text-small text-ink-muted">{matrixOwnershipModeGuidance(authMode, "user_managed")}</p>
			)}
			<DraftField
				{...VERBATIM}
				mono
				name="matrix_user_id"
				required={usesPassword}
				label={usesPassword ? t("channels:matrix.userId") : t("channels:matrix.userIdOptional")}
				draft={userId}
				placeholder="@bot:example.com"
			/>
			<SecretField
				name="matrix_credential"
				required
				label={matrixCredentialLabel(authMode)}
				draft={credential}
				placeholder={matrixCredentialPlaceholder(authMode)}
				hint={
					<>
						{usesPassword ? (
							t("channels:matrix.passwordHelp")
						) : (
							<>
								<RichText text={t("channels:matrix.tokenWhere")} /> {t("channels:matrix.tokenNoEncryption")}
							</>
						)}{" "}
						<ExternalLink href={MATRIX_DOCS_URL}>{t("channels:matrix.setupDocs")}</ExternalLink>
					</>
				}
			/>
			<DraftField
				{...VERBATIM}
				name="matrix_device_display_name"
				label={t("channels:matrix.deviceName")}
				draft={deviceDisplayName}
				placeholder="Antre Matrix Bot"
			/>
			<DmPolicyField policy={dmPolicy} recommended />
			<PlacePolicyField type={ChannelType.Matrix} policy={roomPolicy} recommended />
			<MentionModeField type={ChannelType.Matrix} policy={mentionMode} />
			<ChoiceField
				label={t("channels:matrix.autoJoin")}
				choice={autoJoin}
				options={[
					{ value: "always", label: t("channels:matrix.autoJoinAlways") },
					{ value: "allowlist", label: t("channels:matrix.autoJoinAllowlist") },
					{ value: "off", label: t("channels:matrix.autoJoinOff") },
				]}
			/>
			<SelectField
				label={t("channels:matrix.unknownDm")}
				value={otpSelfApproval.value ? "on" : "off"}
				onChange={(choice) => {
					otpSelfApproval.value = choice !== "off";
				}}
				options={[
					{ value: "on", label: t("channels:matrix.pinOn") },
					{ value: "off", label: t("channels:matrix.pinOff") },
				]}
			/>
			<DraftField
				type="number"
				min="1"
				step="1"
				name="matrix_otp_cooldown_secs"
				label={t("channels:matrix.pinCooldown")}
				hint={t("channels:matrix.pinHint")}
				draft={otpCooldown}
			/>
			<ListArea
				label={t("channels:matrix.dmAllowlist")}
				rows={2}
				draft={userAllowlist}
				placeholder="@alice:example.com"
			/>
			<ListArea
				label={t("channels:matrix.roomAllowlist")}
				rows={2}
				draft={roomAllowlist}
				placeholder="!room:example.com"
			/>
		</ChannelFormFrame>
	);
}

// ── WhatsApp form ───────────────────────────────────────────

function WhatsAppForm({ onConnected }: ChannelFormProps): VNode {
	const accountId = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const allowlist = useSignal("");
	const form = useChannelForm(ChannelType.WhatsApp);
	const id = accountId.value.trim() || "main";
	const [pairingStarted, setPairingStarted] = useState(false);
	const [qrData, setQrData] = useState<string | null>(null);
	const [qrSvg, setQrSvg] = useState<string | null>(null);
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
		const timer = setInterval(async () => {
			try {
				const res = await sendRpc<{ channels?: Channel[] }>("channels.status", {});
				if (!res?.ok) return;
				const ch = (res.payload?.channels || []).find((c) => c.type === "whatsapp" && c.account_id === id);
				if (!ch) return;
				if (ch.status === "connected" || (hadQrRef.current && !ch.extra?.qr_data)) {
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

	function onStartPairing(): void {
		if (form.check({})) startPairing();
	}

	/** The server keeps the account whose pairing failed, and would not show a new code for it. */
	async function onRetryPairing(): Promise<void> {
		form.saving.value = true;
		const params = { type: "whatsapp", account_id: id };
		const { ok, error } = await sendRpc("channels.remove", params, REMOVAL_TIMEOUT_MS);
		if (ok) return startPairing();
		form.saving.value = false;
		setPairingError(reasonOf(error));
	}

	function startPairing(): void {
		hadQrRef.current = false;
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
			if (p.kind === "pairing_failed") setPairingError((p.reason as string) || "");
		});
		const config = { dm_policy: dmPolicy.value, allowlist: entriesOf(allowlist.value) };
		void form.connect(id, config).then((added) => {
			if (!added) {
				unsubRef.current?.();
				unsubRef.current = null;
			}
			setPairingStarted(added);
		});
	}

	// The button that started the pairing is gone with its form.
	useLayoutEffect(() => {
		if (pairingStarted) focusNext(`#${PAIRING_ID}`);
	}, [pairingStarted, pairingError]);

	if (pairingStarted) {
		return (
			<section
				id={PAIRING_ID}
				aria-label={t("channels:whatsapp.linkTitle")}
				className="flex flex-col items-center gap-4"
			>
				{pairingError === null ? (
					<>
						<PairingCode data={qrData} svg={qrSvg} />
						<p className="text-center text-caption text-ink-muted">{t("channels:whatsapp.onlyNew")}</p>
					</>
				) : (
					<RetryNotice
						className="w-full"
						title={t("channels:whatsapp.pairingFailed")}
						retrying={form.saving.value}
						onRetry={onRetryPairing}
					>
						{pairingError}
					</RetryNotice>
				)}
			</section>
		);
	}

	return (
		<ChannelFormFrame
			form={form}
			onSubmit={onStartPairing}
			label={t("channels:whatsapp.startPairing")}
			savingLabel={t("channels:whatsapp.starting")}
		>
			<Guide
				title={t("channels:whatsapp.linkTitle")}
				steps={[t("channels:whatsapp.step1"), t("channels:whatsapp.step2"), t("channels:whatsapp.step3")]}
			>
				<p className="mt-2">{t("channels:whatsapp.onlyNew")}</p>
			</Guide>
			<DraftField
				{...VERBATIM}
				name="whatsapp_account_id"
				label={t("channels:whatsapp.accountIdOptional")}
				draft={accountId}
				placeholder="main"
			/>
			<DmPolicyField policy={dmPolicy} />
			<ListArea
				label={t("channels:whatsapp.allowlistOptional")}
				hint={t("channels:whatsapp.allowlistHint")}
				rows={2}
				draft={allowlist}
				placeholder={t("channels:whatsapp.allowlistPlaceholder")}
			/>
		</ChannelFormFrame>
	);
}

// ── Slack form ──────────────────────────────────────────────

function SlackForm({ onConnected }: ChannelFormProps): VNode {
	const accountId = useSignal("");
	const botToken = useSignal("");
	const connectionMode = useSignal("socket_mode");
	const appToken = useSignal("");
	const apiBaseUrl = useSignal("");
	const signingSecret = useSignal("");
	const streamMode = useSignal("edit_in_place");
	const dmPolicy = useSignal("allowlist");
	const allowlist = useSignal("");
	const form = useChannelForm(ChannelType.Slack);

	function onSubmit(): void {
		const id = accountId.value.trim();
		const bySocket = connectionMode.value === "socket_mode";
		const wrong = {
			slack_account_id: required(id, t("channels:form.accountIdRequired")),
			slack_bot_token: required(botToken.value, t("channels:slack.botTokenRequired")),
			slack_app_token: bySocket ? required(appToken.value, t("channels:slack.appTokenRequired")) : null,
			slack_signing_secret: bySocket ? null : required(signingSecret.value, t("channels:slack.signingSecretRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			bot_token: botToken.value.trim(),
			connection_mode: connectionMode.value,
			dm_policy: dmPolicy.value,
			mention_mode: "mention",
			allowlist: entriesOf(allowlist.value),
			stream_mode: streamMode.value,
		};
		if (bySocket) config.app_token = appToken.value.trim();
		else config.signing_secret = signingSecret.value.trim();
		if (apiBaseUrl.value.trim()) config.api_base_url = apiBaseUrl.value.trim();
		void form.connect(id, config).then((connected) => {
			if (connected) onConnected(id, ChannelType.Slack);
		});
	}

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:slack.connect")}>
			<Guide
				data-testid="slack-setup-guide"
				title={t("channels:slack.guideTitle")}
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
			<DraftField
				{...VERBATIM}
				name="slack_account_id"
				required
				label={t("channels:form.accountId")}
				draft={accountId}
				placeholder={t("channels:slack.accountIdPlaceholder")}
			/>
			<SecretField
				name="slack_bot_token"
				required
				label={t("channels:slack.botToken")}
				draft={botToken}
				placeholder="xoxb-..."
			/>
			<ChoiceField
				label={t("channels:slack.connectionMode")}
				choice={connectionMode}
				options={[
					{ value: "socket_mode", label: t("channels:slack.socketMode") },
					{ value: "events_api", label: t("channels:slack.eventsApi") },
				]}
			/>
			{connectionMode.value === "socket_mode" && (
				<SecretField
					key="app-token"
					name="slack_app_token"
					required
					label={t("channels:slack.appToken")}
					draft={appToken}
					placeholder="xapp-..."
				/>
			)}
			{connectionMode.value === "events_api" && (
				<SecretField
					key="signing-secret"
					name="slack_signing_secret"
					required
					label={t("channels:slack.signingSecret")}
					draft={signingSecret}
					placeholder={t("channels:slack.signingSecretPlaceholder")}
				/>
			)}
			<DraftField
				{...VERBATIM}
				type="url"
				mono
				name="slack_api_base_url"
				label={t("channels:slack.apiBaseUrl")}
				hint={t("channels:slack.apiBaseUrlHint")}
				draft={apiBaseUrl}
				placeholder="https://slack.com/api"
			/>
			<ChoiceField
				id="onboarding-slack-stream-mode"
				label={t("channels:slack.streaming")}
				hint={t("channels:slack.streamHint")}
				choice={streamMode}
				options={[
					{ value: "edit_in_place", label: t("channels:slack.streamEdit") },
					{ value: "native", label: t("channels:slack.streamNative") },
					{ value: "off", label: t("channels:slack.streamOff") },
				]}
			/>
			<DmPolicyField policy={dmPolicy} recommended />
			<ListArea
				label={t("channels:slack.allowedUsers")}
				hint={t("channels:slack.allowedUsersHint")}
				rows={2}
				draft={allowlist}
				placeholder={t("channels:form.example", { value: "U0123456789" })}
			/>
		</ChannelFormFrame>
	);
}

// ── Teams form ──────────────────────────────────────────────

function TeamsForm({ onConnected }: ChannelFormProps): VNode {
	const appId = useSignal("");
	const appPassword = useSignal("");
	const webhookSecret = useSignal("");
	const baseUrl = useSignal(defaultTeamsBaseUrl());
	const bootstrapEndpoint = useSignal("");
	const form = useChannelForm(ChannelType.MsTeams);

	const tailscale = useTailscale();
	const ngrok = useNgrok();
	const cloudflare = useCloudflare();
	const isReading = tailscale.loading || ngrok.loading || cloudflare.loading;
	const publicUrl = isReading ? "" : publicAddress(cloudflare, ngrok, tailscale);
	useEffect(() => {
		if (publicUrl && baseUrl.value === defaultTeamsBaseUrl()) baseUrl.value = publicUrl;
	}, [publicUrl]);

	function onBootstrap(): void {
		const id = appId.value.trim();
		if (!form.errors.accept({ teams_app_id: required(id, t("channels:teams.appIdFirst")) })) return;
		if (!webhookSecret.value.trim()) webhookSecret.value = generateWebhookSecretHex();
		const endpoint = buildTeamsEndpoint(baseUrl.value, id, webhookSecret.value.trim());
		if (form.errors.accept({ teams_base_url: endpoint ? null : t("channels:teams.invalidBaseUrl") })) {
			bootstrapEndpoint.value = endpoint;
		}
	}

	function onSubmit(): void {
		const id = appId.value.trim();
		const wrong = {
			teams_app_id: required(id, t("channels:teams.appIdFirst")),
			teams_app_password: required(appPassword.value, t("channels:teams.appPasswordRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			app_id: id,
			app_password: appPassword.value.trim(),
			dm_policy: "allowlist",
			mention_mode: "mention",
			allowlist: [],
		};
		if (webhookSecret.value.trim()) config.webhook_secret = webhookSecret.value.trim();
		void form.connect(id, config).then((connected) => {
			if (connected) onConnected(id, ChannelType.MsTeams);
		});
	}

	const isLocalUrl =
		!baseUrl.value ||
		/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])/i.test(baseUrl.value) ||
		baseUrl.value === defaultTeamsBaseUrl();

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:page.connectTeams")}>
			{isLocalUrl && (
				<Notice tone="warn" title={t("channels:teams.publicUrlRequired")}>
					<RichText text={t("channels:teams.publicUrlHint")} />
				</Notice>
			)}
			<Notice tone="neutral" title={t("channels:teams.guideTitle")}>
				<div className="flex flex-col gap-2">
					<div className="text-label text-ink-strong">{t("channels:teams.optionA")}</div>
					<GuideSteps
						steps={[
							{ text: t("channels:teams.a1"), links: { link: "https://dev.teams.microsoft.com/bots" } },
							t("channels:teams.a2"),
							t("channels:teams.a3"),
							t("channels:teams.a4"),
						]}
					/>
					<div className="text-label text-ink-strong">{t("channels:teams.optionB")}</div>
					<GuideSteps
						steps={[
							{ text: t("channels:teams.b1"), links: { link: "https://portal.azure.com/#create/Microsoft.AzureBot" } },
							t("channels:teams.b2"),
							t("channels:teams.b3"),
						]}
					/>
					<div>
						<RichText text={t("channels:teams.afterCreate")} />
					</div>
				</div>
			</Notice>
			<DraftField
				{...VERBATIM}
				mono
				name="teams_app_id"
				required
				label={t("channels:teams.appId")}
				draft={appId}
				placeholder={t("channels:teams.appIdPlaceholder")}
			/>
			<SecretField
				name="teams_app_password"
				required
				label={t("channels:teams.appPassword")}
				draft={appPassword}
				placeholder={t("channels:teams.clientSecretPlaceholder")}
			/>
			<DraftField
				mono
				label={
					<>
						{t("channels:teams.webhookSecret")}{" "}
						<span className="text-ink-muted">{t("channels:teams.webhookSecretHint")}</span>
					</>
				}
				draft={webhookSecret}
				placeholder={t("channels:teams.autoGenerate")}
			/>
			<DraftField
				name="teams_base_url"
				mono
				label={
					<>
						{t("channels:teams.publicBaseUrl")}{" "}
						<span className="text-ink-muted">{t("channels:teams.publicBaseUrlHint")}</span>
					</>
				}
				hint={isLocalUrl ? <span className="text-state-warn">{t("channels:teams.localAddress")}</span> : undefined}
				draft={baseUrl}
				placeholder="https://bot.example.com"
			/>
			<Actions>
				<Button onClick={onBootstrap}>{t("channels:teams.generateEndpoint")}</Button>
			</Actions>
			{bootstrapEndpoint.value && (
				<Field label={t("channels:teams.endpointLabel")} hint={t("channels:teams.endpointPaste")}>
					<CopyField label={t("channels:teams.endpointLabel")} value={bootstrapEndpoint.value} />
				</Field>
			)}
		</ChannelFormFrame>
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

	function onSelectType(type: string): void {
		setSelectedType(type);
		setPhase("form");
	}
	function onConnected(name: string, type: string): void {
		setConnectedName(name);
		setConnectedType(type);
		setPhase("success");
	}
	function onAnother(): void {
		if (singleType) {
			setPhase("form");
		} else {
			setPhase("select");
			setSelectedType(null);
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
			{phase === "form" && selectedType === "telegram" && <TelegramForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "whatsapp" && <WhatsAppForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "msteams" && <TeamsForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "discord" && <DiscordForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "slack" && <SlackForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "matrix" && <MatrixForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "nostr" && <NostrForm onConnected={onConnected} />}
			{phase === "form" && selectedType === "signal" && <SignalForm onConnected={onConnected} />}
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
