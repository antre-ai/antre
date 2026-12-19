// ── Channels page (Preact + Signals) ──────────────────────────

import type { Signal } from "@preact/signals";
import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import {
	fetchChannelStatus,
	matrixOwnershipModeGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOwnershipMode,
} from "../channel-utils";
import { RichText } from "../components/RichText";
import { Badge, type Tone } from "../components/ui/Badge";
import { Button, ButtonLink } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { ActionCards } from "../components/ui/ChoiceCards";
import { CopyButton } from "../components/ui/CopyButton";
import { classNames } from "../components/ui/class-names";
import { Disclosure } from "../components/ui/Disclosure";
import { ExternalLink } from "../components/ui/ExternalLink";
import { IconButton } from "../components/ui/IconButton";
import { KeyValue, type KeyValueItem } from "../components/ui/KeyValue";
import { Avatar, List, ListRow } from "../components/ui/List";
import { FormMessage, Notice } from "../components/ui/Notice";
import { Page, Section } from "../components/ui/Page";
import { SelectField } from "../components/ui/Select";
import { EmptyState, Loading } from "../components/ui/States";
import { Steps } from "../components/ui/Steps";
import { type Column, Table } from "../components/ui/Table";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { formatDateTime, formatNumber } from "../format";
import { get as getGon } from "../gon";
import { sendRpc } from "../helpers";
import { hasTranslation, t } from "../i18n";
import { connected } from "../signals";
import * as S from "../state";
import { ChannelType, type RpcResponse } from "../types";
import { showToast } from "../ui";
import { ChannelMark } from "./channels/ChannelMark";
import { ChannelStorage } from "./channels/ChannelStorage";
import { failureReason } from "./channels/form-errors";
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
	/** Set for an account that was signed in through the browser. */
	auth_mode?: string;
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

/** What is known of a list that the server gives. A failed reload keeps the list that was there. */
interface LoadState {
	/** The list has arrived at least once: empty means none. */
	ready: boolean;
	/** Why the last attempt failed. */
	error: string;
	/** The server was asked again after a failure. */
	retrying: boolean;
}

const WAITING: LoadState = { ready: false, error: "", retrying: false };
const LOADED: LoadState = { ready: true, error: "", retrying: false };

function failed(load: LoadState, error: RpcResponse["error"]): LoadState {
	return { ready: load.ready, error: failureReason(error), retrying: false };
}

export const channels: Signal<Channel[]> = signal([]);
const channelsLoad: Signal<LoadState> = signal(WAITING);

export function prefetchChannels(): Promise<void> {
	return fetchChannelStatus().then((res: unknown) => {
		const r = res as RpcResponse<{ channels?: Channel[] }> | undefined;
		if (r?.ok) {
			const list = r.payload?.channels || [];
			channels.value = list;
			channelsLoad.value = LOADED;
			S.setCachedChannels(list);
			if (sendersAccount.value && !selectedSenderChannel()) selectSendersAccount("");
		} else {
			channelsLoad.value = failed(channelsLoad.value, r?.error);
		}
	});
}

/** Place in the list of the channel that was just removed, until the list arrives without it. */
const removedAt: Signal<number | null> = signal(null);
const senders: Signal<SenderEntry[]> = signal([]);
const sendersLoad: Signal<LoadState> = signal(WAITING);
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

/** How messages arrive: in a few words for the line of a channel, in a sentence for its dialog. */
const MODE_TEXTS: Record<string, { line: string; hint: string }> = {
	none: { line: "channels:page.modeSendOnly", hint: "channels:page.hintSendOnly" },
	polling: { line: "channels:page.modePolling", hint: "channels:page.hintPolling" },
	gateway_loop: { line: "channels:page.modeGateway", hint: "channels:page.hintGateway" },
	socket_mode: { line: "channels:page.modeSocket", hint: "channels:page.hintSocket" },
	webhook: { line: "channels:page.modeWebhook", hint: "channels:page.hintWebhook" },
};

/** Slack receives its messages in one of two ways, and its descriptor only tells the default one. */
export function slackInboundMode(connectionMode: string | undefined): string {
	return connectionMode === "events_api" ? "webhook" : "socket_mode";
}

function inboundMode(channel: Channel): string | undefined {
	if (channelType(channel.type) === ChannelType.Slack) return slackInboundMode(channel.config?.connection_mode);
	return channelDescriptor(channel.type)?.capabilities.inbound_mode;
}

export function connectionModeHint(mode: string | undefined): string | undefined {
	const texts = mode ? MODE_TEXTS[mode] : undefined;
	return texts && t(texts.hint);
}

// ── Small sub-components ─────────────────────────────────────

interface ConnectionModeHintProps {
	type: string;
}

export function ConnectionModeHint({ type }: ConnectionModeHintProps): VNode | null {
	const hint = connectionModeHint(channelDescriptor(type)?.capabilities.inbound_mode);
	return hint ? <p className="text-ink-muted">{hint}</p> : null;
}

const STATUS_BADGES: Record<string, { tone: Tone; label: string }> = {
	connected: { tone: "ok", label: "common:status.connected" },
	disconnected: { tone: "warn", label: "common:status.disconnected" },
	error: { tone: "error", label: "channels:card.statusError" },
};

interface StatusBadgeProps {
	status: string | undefined;
}

function StatusBadge({ status }: StatusBadgeProps): VNode {
	const known = status ? STATUS_BADGES[status] : undefined;
	if (known) return <Badge tone={known.tone}>{t(known.label)}</Badge>;
	return <Badge>{status || t("channels:card.statusUnknown")}</Badge>;
}

interface LoadFailureProps {
	title: string;
	load: LoadState;
	onRetry: () => void;
}

function LoadFailure({ title, load, onRetry }: LoadFailureProps): VNode {
	const notice = useRef<HTMLDivElement>(null);
	// The notice goes with its button once the list is there: the focus moves on to what took its place.
	// A passive effect would run too late, when the button is gone and its focus with it.
	useLayoutEffect(
		() => () => {
			if (notice.current?.contains(document.activeElement)) queueMicrotask(() => focusInPanel());
		},
		[],
	);
	return (
		<div ref={notice}>
			<Notice
				tone="error"
				title={title}
				actions={
					<Button size="sm" icon="refresh" busy={load.retrying} onClick={onRetry}>
						{t(load.retrying ? "common:status.loading" : "common:actions.retry")}
					</Button>
				}
			>
				{load.error}
			</Notice>
		</div>
	);
}

// ── Matrix account details ───────────────────────────────────

function matrixFact(label: string, value: unknown): KeyValueItem {
	const text = String(value || "").trim();
	return { label, value: text || "\u2014", mono: true, copy: text || undefined };
}

/** A state in the words of the interface; one it does not know yet is shown as it came. */
function matrixState(kind: "verificationStates" | "recoveryStates", state: string): string {
	const key = `channels:matrix.${kind}.${state}`;
	return hasTranslation(key) ? t(key) : state;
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
			retryOwnershipError.value = failureReason(res?.error, t("channels:matrix.retryFailed"));
		});
	}

	return (
		<div className="flex flex-col gap-2 text-sm text-ink-muted">
			{ownershipIssue === "none" ? (
				<>
					<p className="font-medium text-ink-strong">{modeTitle}</p>
					<p>{modeText}</p>
					{ownershipError && (
						<Notice tone="warn" title={t("channels:matrix.ownNeedsAttention")}>
							{ownershipError}
						</Notice>
					)}
				</>
			) : ownershipIssue === "approval_required" ? (
				<Notice
					tone="warn"
					title={modeTitle}
					actions={
						<>
							{approvalUrl && (
								<ButtonLink variant="primary" size="sm" href={approvalUrl} external>
									{t("channels:matrix.openApproval")}
								</ButtonLink>
							)}
							<Button size="sm" busy={retryingOwnership.value} onClick={retryOwnershipSetup}>
								{t("channels:matrix.checkAgain")}
							</Button>
							<FormMessage error={retryOwnershipError.value} />
						</>
					}
				>
					<p className="mb-2">{modeText}</p>
					<Steps
						steps={[
							<RichText
								key="approve"
								text={t("channels:matrix.approveStep", {
									user: matrixStatus?.user_id || t("channels:matrix.thisAccount"),
								})}
							/>,
							t("channels:matrix.checkStep"),
						]}
					/>
				</Notice>
			) : (
				<Notice tone="warn" title={modeTitle}>
					<p className="mb-2">{modeText}</p>
					<p className="text-xs">{ownershipError}</p>
				</Notice>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<Badge tone={deviceVerified ? "ok" : "warn"}>{verificationText}</Badge>
				<p>
					{t("channels:matrix.crossSigning")}{" "}
					<span className="font-medium text-ink">
						{matrixStatus?.cross_signing_complete ? t("channels:matrix.ready") : t("channels:matrix.notReady")}
					</span>
					{" \u00b7 "}
					{t("channels:matrix.recovery")}{" "}
					<span className="font-medium text-ink">{matrixState("recoveryStates", recoveryState)}</span>
				</p>
			</div>
			{accountDetails.some((fact) => fact.copy) && (
				<Disclosure label={t("channels:matrix.accountDetails")}>
					<KeyValue items={accountDetails} />
				</Disclosure>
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
	void prefetchChannels();
}

function retryChannels(): void {
	channelsLoad.value = { ...channelsLoad.value, retrying: true };
	loadChannels();
}

export function loadSenders(): void {
	const selected = sendersAccount.value;
	if (!selected) return;
	const parsed = parseSenderSelectionKey(selected);
	sendRpc<{ senders?: SenderEntry[] }>("channels.senders.list", {
		type: parsed.type,
		account_id: parsed.account_id,
	}).then((res) => {
		// Another account was chosen while this answer was on its way.
		if (sendersAccount.value !== selected) return;
		if (res?.ok) {
			senders.value = res.payload?.senders || [];
			sendersLoad.value = LOADED;
		} else {
			sendersLoad.value = failed(sendersLoad.value, res?.error);
		}
	});
}

function retrySenders(): void {
	sendersLoad.value = { ...sendersLoad.value, retrying: true };
	loadSenders();
}

function selectSendersAccount(key: string): void {
	senders.value = [];
	sendersLoad.value = WAITING;
	pendingApproval.value = null;
	sendersAccount.value = key;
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
	index: number;
}

/** The server forgets its settings. The keys that these services keep in files of their own stay where they are. */
const KEPT_KEYS: Record<string, string> = {
	[ChannelType.WhatsApp]: "channels:card.keptWhatsApp",
	[ChannelType.Matrix]: "channels:card.keptMatrix",
};

interface RemovalTextProps {
	type: string;
}

/** What the question before a removal says. */
function RemovalText({ type }: RemovalTextProps): VNode {
	const keptKeys = KEPT_KEYS[type];
	return (
		<>
			<p>
				{t(keptKeys ? "channels:card.removeSettings" : "channels:card.removeText", { service: channelLabel(type) })}
			</p>
			{keptKeys && <p>{t(keptKeys)}</p>}
			<p>
				<RichText text={t("channels:card.removeFromFile")} />
			</p>
		</>
	);
}

function ChannelCard({ channel: ch, index }: ChannelCardProps): VNode {
	const removing = useSignal(false);

	async function onRemove(): Promise<void> {
		const name = ch.name || ch.account_id;
		const type = channelType(ch.type);
		const yes = await confirmAction({
			title: t("channels:card.removeConfirm", { name }),
			text: <RemovalText type={type} />,
			confirmLabel: t("channels:card.removeButton"),
			tone: "danger",
		});
		if (!yes) return;
		// Some services need several seconds to stop.
		removing.value = true;
		const res = await sendRpc("channels.remove", { type, account_id: ch.account_id });
		if (res?.ok) removedAt.value = index;
		else {
			showToast(t("channels:card.removeFailed", { name, reason: failureReason(res?.error) }), "error");
		}
		await prefetchChannels();
		removing.value = false;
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
	const mode = inboundMode(ch);
	const modeTexts = mode ? MODE_TEXTS[mode] : undefined;
	const inError = ch.status === "error";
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
			data-channel-row
			leading={
				<Avatar>
					<ChannelMark type={channelType(ch.type)} />
				</Avatar>
			}
			title={<span>{ch.name || ch.account_id || channelLabel(ch.type)}</span>}
			badges={removing.value ? <Badge>{t("channels:card.removing")}</Badge> : <StatusBadge status={ch.status} />}
			error={inError ? ch.details : undefined}
			meta={
				<>
					<div>{[channelLabel(ch.type), modeTexts ? t(modeTexts.line) : mode].filter(Boolean).join(" \u00b7 ")}</div>
					{ch.details && !inError && <div>{ch.details}</div>}
					{sessionLine && <div>{sessionLine}</div>}
					{isMatrix && verificationStateLabel && (
						<div>
							{t("channels:matrix.deviceState", {
								state: matrixState("verificationStates", verificationStateLabel),
							})}
						</div>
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
						disabledReason={removing.value ? t("channels:card.removing") : undefined}
						onClick={() => {
							editingChannel.value = ch;
						}}
					/>
					<IconButton
						icon="trash"
						tone="danger"
						label={t("channels:page.removeTitle", { name: ch.account_id || t("channels:page.channelWord") })}
						busy={removing.value}
						onClick={() => void onRemove()}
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

interface ConnectCardsProps {
	label: string;
	className?: string;
}

function ConnectCards({ label, className }: ConnectCardsProps): VNode {
	const offered = new Set(
		(getGon("channels_offered") || ["telegram", "whatsapp", "discord", "slack", "matrix"]) as string[],
	);
	return (
		<ActionCards
			className={classNames("w-full", className)}
			label={label}
			disabled={!connected.value}
			options={CONNECT_CHOICES.filter(({ type }) => offered.has(type)).map(({ type, labelKey }) => ({
				value: type,
				title: t(labelKey),
				icon: <ChannelMark type={type} />,
			}))}
			onSelect={(type) => {
				const choice = CONNECT_CHOICES.find((candidate) => candidate.type === type);
				if (choice) choice.dialog.value = true;
			}}
		/>
	);
}

// ── Channels tab ─────────────────────────────────────────────

/** Gives back the focus that went with a button, to the row at this place or to the first control of the tab. */
function focusInPanel(index = 0): void {
	if (document.activeElement !== document.body) return;
	const panel = document.getElementById(`channels-panel-${activeTab.value}`);
	const rows = panel?.querySelectorAll("[data-channel-row]");
	const place = rows?.length ? rows[Math.min(index, rows.length - 1)] : panel;
	place?.querySelector<HTMLElement>("button, select")?.focus();
}

function ChannelsTab(): VNode {
	const { ready, error } = channelsLoad.value;
	useEffect(() => {
		if (removedAt.value === null) return;
		focusInPanel(removedAt.value);
		removedAt.value = null;
	}, [channels.value]);
	const offline = connected.value ? undefined : t("channels:page.offline");
	const connectTitle = t(channels.value.length > 0 ? "channels:form.connectAnother" : "channels:page.connectFirst");
	const failure = error && (
		<LoadFailure title={t("channels:page.loadFailed")} load={channelsLoad.value} onRetry={retryChannels} />
	);
	if (!(ready || error)) {
		return (
			<>
				<Loading block />
				<ChannelStorage />
			</>
		);
	}
	if (ready && channels.value.length === 0) {
		return (
			<>
				{failure}
				<EmptyState
					icon="chat"
					title={t("channels:page.noChannels")}
					action={<ConnectCards label={connectTitle} className="mt-2" />}
				>
					{offline ?? t("channels:page.noChannelsHint")}
				</EmptyState>
				<ChannelStorage />
			</>
		);
	}
	return (
		<>
			{failure}
			{channels.value.length > 0 && (
				<List label={t("channels:title")}>
					{channels.value.map((ch, index) => (
						<ChannelCard key={senderSelectionKey(ch)} channel={ch} index={index} />
					))}
				</List>
			)}
			<Section title={connectTitle} hint={offline}>
				<ConnectCards label={connectTitle} />
			</Section>
			<ChannelStorage />
		</>
	);
}

// ── Senders table ────────────────────────────────────────────

interface SenderStatusProps {
	sender: SenderEntry;
}

function SenderStatus({ sender }: SenderStatusProps): VNode {
	if (sender.otp_pending) {
		return (
			<span className="inline-flex flex-wrap items-center gap-x-2">
				<Badge tone="warn">{t("channels:senders.waiting")}</Badge>
				<span className="inline-flex items-center gap-1">
					<span className="font-code">{sender.otp_pending.code}</span>
					<CopyButton iconOnly text={sender.otp_pending.code} label={t("channels:senders.copyCode")} />
				</span>
			</span>
		);
	}
	return sender.allowed ? (
		<Badge tone="ok">{t("channels:senders.allowed")}</Badge>
	) : (
		<Badge tone="error">{t("channels:senders.denied")}</Badge>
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
			selectSendersAccount(senderSelectionKey(channels.value[0]));
		}
	}, [channels.value]);

	useEffect(() => {
		if (connected.value) loadSenders();
	}, [sendersAccount.value, connected.value]);

	if (channels.value.length === 0) {
		const { ready, error } = channelsLoad.value;
		if (error) {
			return <LoadFailure title={t("channels:page.loadFailed")} load={channelsLoad.value} onRetry={retryChannels} />;
		}
		if (!ready) return <Loading block />;
		return (
			<EmptyState icon="users" title={t("channels:page.noChannels")}>
				{t("channels:senders.connectFirst")}
			</EmptyState>
		);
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
		}).then((res) => {
			const name = sender.sender_name || sender.peer_id;
			if (res?.ok) showToast(t("channels:senders.deniedToast", { name }));
			else {
				showToast(t("channels:senders.denyFailed", { name, reason: failureReason(res?.error) }), "error");
			}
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
				onChange={selectSendersAccount}
				options={channels.value.map((ch) => ({ value: senderSelectionKey(ch), label: ch.name || ch.account_id }))}
			/>
			{sendersLoad.value.error && (
				<LoadFailure title={t("channels:senders.loadFailed")} load={sendersLoad.value} onRetry={retrySenders} />
			)}
			{!(sendersLoad.value.ready || sendersLoad.value.error) && <Loading block />}
			{sendersLoad.value.ready && senders.value.length === 0 && (
				<EmptyState compact title={t("channels:senders.noMessagesYet")} />
			)}
			{senders.value.some((sender) => sender.otp_pending) && (
				<p className="text-sm text-ink-muted">{t("channels:senders.codeHint")}</p>
			)}
			{senders.value.length > 0 && (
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

/** The server and the dialog can both notice that the phone has paired: the second one finds nothing to do. */
export function finishWhatsAppPairing(accountId: string | undefined): void {
	if (!accountId || accountId !== waPairingAccountId.value) return;
	waPairingAccountId.value = null;
	waQrData.value = null;
	waQrSvg.value = null;
	showAddWhatsApp.value = false;
	showToast(t("channels:page.whatsappConnected"));
	loadChannels();
}

/** A code that was not there before also ends a failure: WhatsApp gives another chance. */
export function showWhatsAppCode(data: string | undefined, svg: string | undefined): void {
	if (!data) return;
	if (data !== waQrData.value) {
		waPairingError.value = null;
		waQrSvg.value = null;
	}
	waQrData.value = data;
	if (svg) waQrSvg.value = svg;
}

function handleWhatsAppPairingEvent(p: ChannelEvent): void {
	if (p.kind === "pairing_qr_code" && p.account_id === waPairingAccountId.value) {
		showWhatsAppCode(p.qr_data, p.qr_svg);
	}
	if (p.kind === "pairing_complete") finishWhatsAppPairing(p.account_id);
	if (p.kind === "pairing_failed" && p.account_id === waPairingAccountId.value) {
		waPairingError.value = p.reason || t("common:errors.pairingFailed");
	}
}

function handleChannelEvent(_payload: unknown): void {
	const p = _payload as ChannelEvent;
	handleWhatsAppPairingEvent(p);
	if (["otp_resolved", "pairing_complete", "account_disabled", "status_changed"].includes(p.kind)) loadChannels();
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
				<PageHeader title={t("channels:title")} />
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
				<TabPanel idBase="channels" tab={activeTab.value} className="flex flex-col gap-6">
					{activeTab.value === "channels" ? <ChannelsTab /> : <SendersTab />}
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
	removedAt.value = null;
	selectSendersAccount("");
	// What was read before this page opened shows at once, while it is read again.
	const cached = S.cachedChannels as Channel[] | null;
	channels.value = cached ?? [];
	channelsLoad.value = cached ? LOADED : WAITING;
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
