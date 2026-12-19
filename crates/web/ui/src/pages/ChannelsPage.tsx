// ── Channels page (Preact + Signals) ──────────────────────────

import type { Signal } from "@preact/signals";
import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import {
	channelStorageNote,
	fetchChannelStatus,
	matrixOwnershipModeGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOwnershipMode,
} from "../channel-utils";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button, ButtonLink } from "../components/ui/Button";
import { Actions, PageHeader } from "../components/ui/Card";
import { CopyButton } from "../components/ui/CopyButton";
import { Disclosure } from "../components/ui/Disclosure";
import { ExternalLink } from "../components/ui/ExternalLink";
import { IconButton } from "../components/ui/IconButton";
import { KeyValue, type KeyValueItem } from "../components/ui/KeyValue";
import { Avatar, List, ListRow } from "../components/ui/List";
import { FormMessage, Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { SelectField } from "../components/ui/Select";
import { EmptyState } from "../components/ui/States";
import { type Column, Table } from "../components/ui/Table";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { formatDateTime, formatNumber } from "../format";
import { get as getGon } from "../gon";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { connected } from "../signals";
import * as S from "../state";
import { ChannelType } from "../types";
import { showToast } from "../ui";
import { ChannelMark } from "./channels/ChannelMark";
import { AddDiscordModal } from "./channels/modals/AddDiscordModal";
import { AddMatrixModal } from "./channels/modals/AddMatrixModal";
import { AddNostrModal } from "./channels/modals/AddNostrModal";
import { AddSignalModal } from "./channels/modals/AddSignalModal";
import { AddSlackModal } from "./channels/modals/AddSlackModal";
import { AddTeamsModal } from "./channels/modals/AddTeamsModal";
// ── Sub-module imports (modals + shared fields) ──────────────
import { AddTelegramModal } from "./channels/modals/AddTelegramModal";
import { AddWhatsAppModal } from "./channels/modals/AddWhatsAppModal";
import { ApproveSenderModal } from "./channels/modals/ApproveSenderModal";
import { EditChannelModal } from "./channels/modals/EditChannelModal";

// ── Types ────────────────────────────────────────────────────

interface ChannelSession {
	key: string;
	label?: string;
	active?: boolean;
	messageCount?: number;
}

interface MatrixVerificationPrompt {
	flow_id?: string;
	other_user_id: string;
}

interface MatrixStatus {
	user_id?: string;
	device_id?: string;
	device_display_name?: string;
	ownership_mode?: string;
	auth_mode?: string;
	recovery_state?: string;
	device_verified_by_owner?: boolean;
	ownership_error?: string;
	cross_signing_complete?: boolean;
	verification_state?: string;
	pending_verifications?: MatrixVerificationPrompt[];
}

interface ChannelExtra {
	matrix?: MatrixStatus;
	qr_data?: string;
	qr_svg?: string;
}

/** Channel config fields (union of all channel types). */
export interface ChannelConfig {
	// Common
	token?: string;
	dm_policy?: string;
	mention_mode?: string;
	allowlist?: string[];
	// Senders allowed to run /sh, shell command mode, and host-reaching tools.
	operators?: string[];
	model?: string;
	model_provider?: string;
	/** Account of the model's provider; absent is Automatic. */
	account_id?: string | null;
	// Teams
	app_id?: string;
	app_password?: string;
	webhook_secret?: string;
	stream_mode?: string;
	reply_style?: string;
	welcome_card?: boolean;
	bot_name?: string;
	// Slack
	bot_token?: string;
	app_token?: string;
	api_base_url?: string;
	connection_mode?: string;
	group_policy?: string;
	signing_secret?: string;
	channel_allowlist?: string[];
	ack_reactions?: boolean;
	reaction_triggers?: boolean;
	rich_blocks?: boolean;
	// Matrix
	homeserver?: string;
	user_id?: string;
	password?: string | null;
	access_token?: string;
	device_id?: string;
	device_display_name?: string | null;
	ownership_mode?: string;
	room_policy?: string;
	auto_join?: string;
	user_allowlist?: string[];
	room_allowlist?: string[];
	otp_self_approval?: boolean;
	otp_cooldown_secs?: number;
	// Nostr
	secret_key?: string;
	relays?: string[];
	allowed_pubkeys?: string[];
	groups?: string[];
	group_mention_mode?: string;
	group_message_kind?: string;
	group_ack_reactions?: boolean;
	// Signal
	account?: string;
	account_uuid?: string;
	http_url?: string;
	group_allowlist?: string[];
	text_chunk_limit?: number;
	// Advanced config patch pass-through
	[key: string]: unknown;
}

export interface Channel {
	type: string;
	account_id: string;
	name?: string;
	details?: string;
	status?: string;
	config?: ChannelConfig;
	sessions?: ChannelSession[];
	extra?: ChannelExtra;
}

interface ChannelDescriptor {
	channel_type: string;
	capabilities: {
		inbound_mode: string;
	};
}

export interface TailscaleStatus {
	mode?: string;
	url?: string;
	installed?: boolean;
	tailscale_up?: boolean;
}

export interface SenderEntry {
	peer_id: string;
	sender_name?: string;
	username?: string;
	message_count: number;
	last_seen?: number;
	allowed?: boolean;
	otp_pending?: { code: string };
}

interface ChannelEvent {
	kind: string;
	account_id?: string;
	channel_type?: string;
	qr_data?: string;
	qr_svg?: string;
	reason?: string;
}

// ── Module-level signals ─────────────────────────────────────

const channels: Signal<Channel[]> = signal([]);

export function prefetchChannels(): Promise<void> {
	return fetchChannelStatus().then((res: unknown) => {
		const r = res as { ok?: boolean; payload?: { channels?: Channel[] } } | undefined;
		if (r?.ok) {
			const ch = r.payload?.channels || [];
			channels.value = ch;
			S.setCachedChannels(ch);
		}
	});
}

const senders: Signal<SenderEntry[]> = signal([]);
type ChannelsTabId = "channels" | "senders";
const activeTab: Signal<ChannelsTabId> = signal("channels");
export const showAddTelegram: Signal<boolean> = signal(false);
export const showAddTeams: Signal<boolean> = signal(false);
export const showAddDiscord: Signal<boolean> = signal(false);
export const showAddWhatsApp: Signal<boolean> = signal(false);
export const showAddSlack: Signal<boolean> = signal(false);
export const showAddMatrix: Signal<boolean> = signal(false);
export const showAddNostr: Signal<boolean> = signal(false);
export const showAddSignal: Signal<boolean> = signal(false);
export const editingChannel: Signal<Channel | null> = signal(null);
const sendersAccount: Signal<string> = signal("");

/// Sender awaiting an approve-role decision, or null when the dialog is closed.
export const pendingApproval: Signal<SenderEntry | null> = signal(null);

/// The channel whose senders tab is currently shown.
export function selectedSenderChannel(): Channel | null {
	const parsed = parseSenderSelectionKey(sendersAccount.value || "");
	return (
		channels.value.find((ch) => ch.account_id === parsed.account_id && channelType(ch.type) === parsed.type) || null
	);
}

// Track WhatsApp pairing state (updated by WebSocket events).
export const waQrData: Signal<string | null> = signal(null);
export const waQrSvg: Signal<string | null> = signal(null);
export const waPairingAccountId: Signal<string | null> = signal(null);
export const waPairingError: Signal<string | null> = signal(null);

// ── Helpers ──────────────────────────────────────────────────

export function channelType(type: string | undefined): string {
	return type || "telegram";
}

export function channelLabel(type: string | undefined): string {
	const kind = channelType(type);
	if (kind === "msteams") return "Microsoft Teams";
	if (kind === "discord") return "Discord";
	if (kind === "whatsapp") return "WhatsApp";
	if (kind === "slack") return "Slack";
	if (kind === "matrix") return "Matrix";
	if (kind === "nostr") return "Nostr";
	if (kind === "signal") return "Signal";
	return "Telegram";
}

function channelDescriptor(type: string | undefined): ChannelDescriptor | null {
	const descs = (getGon("channel_descriptors") || []) as ChannelDescriptor[];
	return descs.find((d) => d.channel_type === channelType(type)) || null;
}

const MODE_LABEL_KEYS: Record<string, string> = {
	none: "channels:page.modeSendOnly",
	polling: "channels:page.modePolling",
	gateway_loop: "channels:page.modeGateway",
	socket_mode: "channels:page.modeSocket",
	webhook: "channels:page.modeWebhook",
};

function modeLabelFor(mode: string): string | undefined {
	const key = MODE_LABEL_KEYS[mode];
	return key ? t(key) : undefined;
}

const MODE_HINT_KEYS: Record<string, string> = {
	webhook: "channels:page.hintWebhook",
	polling: "channels:page.hintPolling",
	gateway_loop: "channels:page.hintGateway",
	socket_mode: "channels:page.hintSocket",
	none: "channels:page.hintSendOnly",
};

// ── Small sub-components ─────────────────────────────────────

interface ConnectionModeHintProps {
	type: string;
}

export function ConnectionModeHint({ type }: ConnectionModeHintProps): VNode | null {
	const desc = channelDescriptor(type);
	if (!desc) return null;
	const hintKey = MODE_HINT_KEYS[desc.capabilities.inbound_mode];
	const hint = hintKey ? t(hintKey) : undefined;
	if (!hint) return null;
	return (
		<p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
			<Badge outline>{modeLabelFor(desc.capabilities.inbound_mode)}</Badge>
			<span className="min-w-0">{hint}</span>
		</p>
	);
}

function ChannelStorageNotice(): VNode {
	return (
		<Notice tone="neutral">
			<strong>{t("channels:form.storageNote")}</strong> {channelStorageNote()}
		</Notice>
	);
}

// ── Matrix account details ───────────────────────────────────

function matrixFact(label: string, value: unknown): KeyValueItem {
	const text = String(value || "").trim();
	return { label, value: text || "\u2014", mono: true, copy: text || undefined };
}

// ── Matrix ownership card ────────────────────────────────────

interface MatrixOwnershipCardProps {
	channel: Channel;
	matrixStatus: MatrixStatus;
}

function MatrixOwnershipCard({ channel, matrixStatus }: MatrixOwnershipCardProps): VNode {
	const retryingOwnership = useSignal(false);
	const retryOwnershipError = useSignal("");
	const ownershipMode = normalizeMatrixOwnershipMode(matrixStatus?.ownership_mode);
	const authMode = normalizeMatrixAuthMode(matrixStatus?.auth_mode);
	const recoveryState = String(matrixStatus?.recovery_state || "unknown");
	const deviceVerified = !!matrixStatus?.device_verified_by_owner;
	const ownershipError = String(matrixStatus?.ownership_error || "").trim();
	const approvalMatch = ownershipError.match(/https?:\/\/\S+/);
	const ownershipIssue =
		ownershipMode !== "antre_owned" || ownershipError.length === 0
			? "none"
			: ownershipError.includes("requires browser approval to reset cross-signing")
				? "approval_required"
				: ownershipError.includes("incomplete secret storage")
					? "incomplete_secret_storage"
					: "generic_blocked";
	const modeTitle =
		ownershipIssue === "approval_required"
			? t("channels:matrix.ownApprovalRequired")
			: ownershipIssue === "none"
				? ownershipMode === "antre_owned"
					? t("channels:matrix.ownManaged")
					: t("channels:matrix.ownUserManaged")
				: t("channels:matrix.ownBlocked");
	const modeText =
		ownershipIssue === "approval_required"
			? t("channels:matrix.ownApprovalText")
			: ownershipIssue === "incomplete_secret_storage"
				? t("channels:matrix.ownPartialText")
				: ownershipIssue === "generic_blocked"
					? t("channels:matrix.ownFailedText")
					: authMode === "password" || authMode === "oidc"
						? matrixOwnershipModeGuidance(authMode, ownershipMode)
						: t("channels:matrix.ownTokenText");
	const approvalUser = matrixStatus?.user_id || t("channels:matrix.thisAccount");
	const detailTitle =
		ownershipIssue === "approval_required"
			? t("channels:matrix.ownBrowserPending")
			: ownershipError
				? t("channels:matrix.ownNeedsAttention")
				: "";
	const detailText =
		ownershipIssue === "approval_required"
			? t("channels:matrix.approveResetText", { user: approvalUser })
			: ownershipError;
	const approvalUrl = approvalMatch ? approvalMatch[0].replace(/[;),.]+$/, "") : "";
	const verificationText = deviceVerified
		? t("channels:matrix.deviceVerified")
		: t("channels:matrix.deviceNotVerified");
	const accountDetails = [
		matrixFact(t("channels:matrix.homeserverShort"), channel.config?.homeserver),
		matrixFact(t("channels:matrix.userShort"), matrixStatus?.user_id),
		matrixFact(t("channels:matrix.deviceId"), matrixStatus?.device_id),
		matrixFact(
			t("channels:matrix.deviceNameShort"),
			matrixStatus?.device_display_name || channel.config?.device_display_name,
		),
	];

	function retryOwnershipSetup(): void {
		retryingOwnership.value = true;
		retryOwnershipError.value = "";
		sendRpc("channels.retry_ownership", {
			type: channelType(channel.type),
			account_id: channel.account_id,
		}).then((res) => {
			retryingOwnership.value = false;
			if (res?.ok) {
				showToast(t("channels:matrix.retrying"));
				loadChannels();
				return;
			}
			retryOwnershipError.value =
				(res?.error as { message?: string; detail?: string })?.message ||
				(res?.error as { detail?: string })?.detail ||
				t("channels:matrix.retryFailed");
		});
	}

	return (
		<div className="flex flex-col gap-2 text-sm text-ink-muted">
			<div className="flex flex-wrap items-center gap-2">
				<span className="font-medium text-ink-strong">{modeTitle}</span>
				<Badge tone={deviceVerified ? "ok" : "warn"}>{verificationText}</Badge>
			</div>
			<p>{modeText}</p>
			<p>
				{t("channels:matrix.crossSigning")}{" "}
				<span className="font-medium text-ink">
					{matrixStatus?.cross_signing_complete ? t("channels:matrix.ready") : t("channels:matrix.notReady")}
				</span>
				. {t("channels:matrix.recovery")} <span className="font-medium text-ink">{recoveryState}</span>.
			</p>
			{accountDetails.some((fact) => fact.copy) && (
				<Disclosure label={t("channels:matrix.accountDetails")}>
					<KeyValue items={accountDetails} />
				</Disclosure>
			)}
			{detailTitle && (
				<Notice
					tone="warn"
					title={detailTitle}
					actions={
						ownershipIssue === "approval_required" && approvalUrl ? (
							<>
								<ButtonLink variant="primary" size="sm" longLabel="wrap" href={approvalUrl} external>
									{t("channels:matrix.openApproval", { user: approvalUser })}
								</ButtonLink>
								<Button size="sm" busy={retryingOwnership.value} onClick={retryOwnershipSetup}>
									{retryingOwnership.value ? t("channels:matrix.retryingShort") : t("channels:matrix.resetDone")}
								</Button>
								<FormMessage error={retryOwnershipError.value} />
							</>
						) : undefined
					}
				>
					<p>{detailText}</p>
					{ownershipIssue === "approval_required" && approvalUrl && (
						<p>
							{t("channels:matrix.signedInto")}{" "}
							<span className="font-code">{matrixStatus?.user_id || t("channels:matrix.theBotAccount")}</span>.
						</p>
					)}
				</Notice>
			)}
		</div>
	);
}

// ── Sender selection helpers ─────────────────────────────────

function senderSelectionKey(ch: Channel): string {
	return `${channelType(ch.type)}::${ch.account_id}`;
}

function parseSenderSelectionKey(key: string): { type: string; account_id: string } {
	const idx = key.indexOf("::");
	if (idx < 0) return { type: "telegram", account_id: key };
	return {
		type: key.slice(0, idx) || "telegram",
		account_id: key.slice(idx + 2),
	};
}

// ── Data loaders ─────────────────────────────────────────────

export function loadChannels(): void {
	fetchChannelStatus().then((res: unknown) => {
		const r = res as { ok?: boolean; payload?: { channels?: Channel[] } } | undefined;
		if (r?.ok) {
			const ch = r.payload?.channels || [];
			channels.value = ch;
			S.setCachedChannels(ch);
		}
	});
}

export function loadSenders(): void {
	const selected = sendersAccount.value;
	if (!selected) {
		senders.value = [];
		return;
	}
	const parsed = parseSenderSelectionKey(selected);
	sendRpc<{ senders?: SenderEntry[] }>("channels.senders.list", {
		type: parsed.type,
		account_id: parsed.account_id,
	}).then((res) => {
		if (res?.ok) senders.value = (res.payload?.senders || []) as SenderEntry[];
	});
}

// ── Channel card ─────────────────────────────────────────────

interface MatrixVerificationsProps {
	prompts: MatrixVerificationPrompt[];
}

function MatrixVerifications({ prompts }: MatrixVerificationsProps): VNode {
	return (
		<Notice tone="info" title={t("channels:matrix.verificationPending")}>
			{prompts.map((prompt) => (
				<div key={prompt.flow_id ?? prompt.other_user_id}>
					<p>{t("channels:matrix.verifyWith", { user: prompt.other_user_id })}</p>
					<p>
						<RichText text={t("channels:matrix.verifyHint")} />
					</p>
				</div>
			))}
		</Notice>
	);
}

interface ChannelCardProps {
	channel: Channel;
}

function ChannelCard({ channel: ch }: ChannelCardProps): VNode {
	function onRemove(): void {
		confirmAction({
			title: t("channels:card.removeConfirm", { name: ch.name || ch.account_id }),
			confirmLabel: t("common:actions.remove"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			sendRpc("channels.remove", { type: channelType(ch.type), account_id: ch.account_id }).then((r) => {
				if (r?.ok) loadChannels();
			});
		});
	}

	let sessionLine = "";
	if (ch.sessions && ch.sessions.length > 0) {
		const active = ch.sessions.filter((s) => s.active);
		sessionLine =
			active.length > 0
				? active
						.map((s) => t("channels:card.sessionInfo", { label: s.label || s.key, count: s.messageCount ?? 0 }))
						.join(", ")
				: t("channels:page.noActiveSession");
	}
	const desc = channelDescriptor(ch.type);
	const modeLabel = desc ? modeLabelFor(desc.capabilities.inbound_mode) || desc.capabilities.inbound_mode : null;
	const matrixStatus = ch.extra?.matrix || null;
	const pendingVerifications = Array.isArray(matrixStatus?.pending_verifications)
		? matrixStatus.pending_verifications
		: [];
	const verificationStateLabel = matrixStatus?.verification_state || null;
	const isMatrix = channelType(ch.type) === "matrix";
	const showVerifications = isMatrix && pendingVerifications.length > 0;
	const showOwnershipCard =
		isMatrix &&
		!!matrixStatus &&
		!!(matrixStatus.user_id || matrixStatus.device_id || ch.config?.homeserver || matrixStatus.ownership_error);

	return (
		<ListRow
			leading={
				<Avatar>
					<ChannelMark type={channelType(ch.type)} />
				</Avatar>
			}
			title={<span>{ch.name || ch.account_id || channelLabel(ch.type)}</span>}
			badges={
				<>
					<Badge tone={ch.status === "connected" ? "ok" : "info"}>{ch.status || "unknown"}</Badge>
					{modeLabel && <Badge outline>{modeLabel}</Badge>}
				</>
			}
			meta={
				<>
					{ch.details && <div>{ch.details}</div>}
					{sessionLine && <div>{sessionLine}</div>}
					{isMatrix && verificationStateLabel && (
						<div>{t("channels:matrix.deviceState", { state: verificationStateLabel })}</div>
					)}
					{channelType(ch.type) === "telegram" && ch.account_id && (
						<ExternalLink href={`https://t.me/${ch.account_id}`}>t.me/{ch.account_id}</ExternalLink>
					)}
				</>
			}
			actions={
				<>
					<IconButton
						icon="edit"
						label={t("channels:page.editTitle", { name: ch.account_id || t("channels:page.channelWord") })}
						onClick={() => {
							editingChannel.value = ch;
						}}
					/>
					<IconButton
						icon="trash"
						tone="danger"
						label={t("channels:page.removeTitle", { name: ch.account_id || t("channels:page.channelWord") })}
						onClick={onRemove}
					/>
				</>
			}
		>
			{(showVerifications || showOwnershipCard) && (
				<div className="flex flex-col gap-3">
					{showVerifications && <MatrixVerifications prompts={pendingVerifications} />}
					{showOwnershipCard && matrixStatus && <MatrixOwnershipCard channel={ch} matrixStatus={matrixStatus} />}
				</div>
			)}
		</ListRow>
	);
}

// ── Connect channel buttons ──────────────────────────────────

interface ConnectChoice {
	type: string;
	labelKey: string;
	dialog: Signal<boolean>;
}

const CONNECT_CHOICES: ConnectChoice[] = [
	{ type: ChannelType.Telegram, labelKey: "onboarding:channel.connectTelegram", dialog: showAddTelegram },
	{ type: ChannelType.MsTeams, labelKey: "channels:page.connectTeams", dialog: showAddTeams },
	{ type: ChannelType.Discord, labelKey: "channels:page.connectDiscord", dialog: showAddDiscord },
	{ type: ChannelType.Slack, labelKey: "channels:slack.connect", dialog: showAddSlack },
	{ type: ChannelType.Matrix, labelKey: "channels:matrix.connect", dialog: showAddMatrix },
	{ type: ChannelType.WhatsApp, labelKey: "channels:page.connectWhatsApp", dialog: showAddWhatsApp },
	{ type: ChannelType.Nostr, labelKey: "channels:nostr.connect", dialog: showAddNostr },
	{ type: ChannelType.Signal, labelKey: "channels:signal.connect", dialog: showAddSignal },
];

function ConnectButtons(): VNode {
	const offered = new Set(
		(getGon("channels_offered") || ["telegram", "whatsapp", "discord", "slack", "matrix"]) as string[],
	);
	return (
		<>
			{CONNECT_CHOICES.filter(({ type }) => offered.has(type)).map(({ type, labelKey, dialog }) => (
				<Button
					key={type}
					icon={<ChannelMark type={type} />}
					onClick={() => {
						if (connected.value) dialog.value = true;
					}}
				>
					{t(labelKey)}
				</Button>
			))}
		</>
	);
}

// ── Channels tab ─────────────────────────────────────────────

function ChannelsTab(): VNode {
	if (channels.value.length === 0) {
		return (
			<EmptyState
				icon="chat"
				title={t("channels:page.noChannels")}
				action={
					<Actions className="justify-center">
						<ConnectButtons />
					</Actions>
				}
			/>
		);
	}
	return (
		<List label={t("channels:title")}>
			{channels.value.map((ch) => (
				<ChannelCard key={senderSelectionKey(ch)} channel={ch} />
			))}
		</List>
	);
}

// ── Senders table ────────────────────────────────────────────

interface SenderStatusProps {
	sender: SenderEntry;
}

function SenderStatus({ sender }: SenderStatusProps): VNode {
	if (sender.otp_pending) {
		return (
			<span className="inline-flex items-center gap-1">
				<Badge tone="warn">
					{t("channels:senders.otpPrefix")}
					<span className="font-code">{sender.otp_pending.code}</span>
				</Badge>
				<CopyButton iconOnly text={sender.otp_pending.code} label={t("channels:senders.copyCode")} />
			</span>
		);
	}
	return sender.allowed ? (
		<Badge tone="ok">{t("channels:senders.allowed")}</Badge>
	) : (
		<Badge>{t("channels:senders.denied")}</Badge>
	);
}

function senderUsername(sender: SenderEntry): string {
	const username = String(sender.username || "");
	if (!username) return "\u2014";
	return username.startsWith("@") ? username : `@${username}`;
}

function senderColumns(onAction: (sender: SenderEntry, action: "approve" | "deny") => void): Column<SenderEntry>[] {
	return [
		{
			id: "sender",
			header: t("channels:senders.colSender"),
			wrap: true,
			cell: (sender) => sender.sender_name || sender.peer_id,
		},
		{ id: "username", header: t("channels:senders.colUsername"), wrap: true, cell: senderUsername },
		{
			id: "messages",
			header: t("channels:senders.colMessages"),
			align: "end",
			cell: (sender) => formatNumber(sender.message_count),
		},
		{
			id: "lastSeen",
			header: t("channels:senders.colLastSeen"),
			cell: ({ last_seen: seconds }) =>
				seconds ? <time data-epoch-ms={seconds * 1000}>{formatDateTime(seconds * 1000)}</time> : "\u2014",
		},
		{ id: "status", header: t("channels:senders.colStatus"), cell: (sender) => <SenderStatus sender={sender} /> },
		{
			id: "action",
			header: t("channels:senders.colAction"),
			hideHeader: true,
			align: "end",
			cell: (sender) =>
				sender.allowed ? (
					<Button size="sm" variant="danger" onClick={() => onAction(sender, "deny")}>
						{t("channels:senders.deny")}
					</Button>
				) : (
					<Button size="sm" onClick={() => onAction(sender, "approve")}>
						{t("channels:senders.approve")}
					</Button>
				),
		},
	];
}

// ── Senders tab ──────────────────────────────────────────────

function SendersTab(): VNode {
	useEffect(() => {
		if (channels.value.length > 0 && !sendersAccount.value) {
			sendersAccount.value = senderSelectionKey(channels.value[0]);
		}
	}, [channels.value]);

	useEffect(() => {
		loadSenders();
	}, [sendersAccount.value]);

	if (channels.value.length === 0) {
		return <EmptyState compact title={t("channels:empty.noChannelsConfigured")} />;
	}

	// Approving asks for a role first: access and host privilege are separate
	// grants, so "Approve" must never silently confer the latter.
	function onAction(sender: SenderEntry, action: "approve" | "deny"): void {
		if (action === "approve") {
			pendingApproval.value = sender;
			return;
		}
		const parsed = parseSenderSelectionKey(sendersAccount.value);
		sendRpc("channels.senders.deny", {
			type: parsed.type,
			account_id: parsed.account_id,
			identifier: sender.username || sender.peer_id,
		}).then(() => {
			loadSenders();
			loadChannels();
		});
	}

	return (
		<>
			<SelectField
				className="max-w-sm"
				label={t("channels:senders.accountLabel")}
				value={sendersAccount.value}
				onChange={(key) => {
					sendersAccount.value = key;
				}}
				options={channels.value.map((ch) => ({ value: senderSelectionKey(ch), label: ch.name || ch.account_id }))}
			/>
			{senders.value.length === 0 ? (
				<EmptyState compact title={t("channels:senders.noMessagesYet")} />
			) : (
				<Table
					label={t("channels:tabs.senders")}
					stackOnPhone
					columns={senderColumns(onAction)}
					rows={senders.value}
					rowKey={(sender) => sender.peer_id}
				/>
			)}
		</>
	);
}

// ── Channel event handlers ───────────────────────────────────

function handleWhatsAppPairingEvent(p: ChannelEvent): void {
	if (p.kind === "pairing_qr_code" && p.account_id === waPairingAccountId.value) {
		waQrData.value = p.qr_data || null;
		waQrSvg.value = p.qr_svg || null;
	}
	if (p.kind === "pairing_complete" && p.account_id === waPairingAccountId.value) {
		showToast(t("channels:page.whatsappConnected"));
		showAddWhatsApp.value = false;
		waPairingAccountId.value = null;
		waQrData.value = null;
		waQrSvg.value = null;
		loadChannels();
	}
	if (p.kind === "pairing_failed" && p.account_id === waPairingAccountId.value) {
		waPairingError.value = p.reason || t("common:errors.pairingFailed");
	}
}

function handleChannelEvent(_payload: unknown): void {
	const p = _payload as ChannelEvent;
	if (p.kind === "otp_resolved") {
		loadChannels();
	}
	handleWhatsAppPairingEvent(p);
	if (p.kind === "pairing_complete" || p.kind === "account_disabled") {
		loadChannels();
	}
	const selected = parseSenderSelectionKey(sendersAccount.value || "");
	if (
		activeTab.value === "senders" &&
		selected.account_id === p.account_id &&
		selected.type === channelType(p.channel_type) &&
		(p.kind === "inbound_message" || p.kind === "otp_challenge" || p.kind === "otp_resolved")
	) {
		loadSenders();
	}
}

// ── Main page component ──────────────────────────────────────

function ChannelsPageComponent(): VNode {
	useEffect(() => {
		S.setRefreshChannelsPage(loadChannels);
		// Use prefetched cache for instant render
		if (S.cachedChannels !== null) channels.value = S.cachedChannels as Channel[];
		if (connected.value) loadChannels();

		const unsub = onEvent("channel", handleChannelEvent);
		S.setChannelEventUnsub(unsub);

		return () => {
			S.setRefreshChannelsPage(null);
			if (unsub) unsub();
			S.setChannelEventUnsub(null);
		};
	}, [connected.value]);

	return (
		<div className="min-w-0 flex-1 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("channels:title")}
					actions={activeTab.value === "channels" && channels.value.length > 0 && <ConnectButtons />}
				/>
				<TabBar<ChannelsTabId>
					idBase="channels"
					label={t("channels:title")}
					tabs={[
						{ id: "channels", label: t("channels:title"), count: channels.value.length || undefined },
						{ id: "senders", label: t("channels:tabs.senders"), count: senders.value.length || undefined },
					]}
					active={activeTab.value}
					onChange={(id) => {
						activeTab.value = id;
					}}
				/>
				<TabPanel idBase="channels" tab={activeTab.value} className="flex flex-col gap-4">
					{activeTab.value === "channels" ? (
						<>
							<ChannelStorageNotice />
							<ChannelsTab />
						</>
					) : (
						<SendersTab />
					)}
				</TabPanel>
			</Page>
			<AddTelegramModal />
			<AddTeamsModal />
			<AddDiscordModal />
			<AddSlackModal />
			<AddMatrixModal />
			<AddNostrModal />
			<AddSignalModal />
			<AddWhatsAppModal />
			<EditChannelModal />
			<ApproveSenderModal />
		</div>
	);
}

// ── Mount / unmount exports ──────────────────────────────────

let _channelsContainer: HTMLElement | null = null;

export function initChannels(container: HTMLElement): void {
	_channelsContainer = container;
	activeTab.value = "channels";
	showAddTelegram.value = false;
	showAddTeams.value = false;
	showAddDiscord.value = false;
	showAddSlack.value = false;
	showAddMatrix.value = false;
	showAddNostr.value = false;
	showAddSignal.value = false;
	showAddWhatsApp.value = false;
	editingChannel.value = null;
	sendersAccount.value = "";
	senders.value = [];
	render(<ChannelsPageComponent />, container);
}

export function teardownChannels(): void {
	S.setRefreshChannelsPage(null);
	if (S.channelEventUnsub) {
		S.channelEventUnsub();
		S.setChannelEventUnsub(null);
	}
	if (_channelsContainer) render(null, _channelsContainer);
	_channelsContainer = null;
}
