// ── Transcript message components ───────────────────────────

import { useLayoutEffect, useRef } from "preact/hooks";
import type { ChannelFooterInfo } from "../../../chat-ui";
import { Badge, StatusDot } from "../../../components/ui/Badge";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Icon } from "../../../components/ui/Icon";
import { contextMenuTrigger } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { Prose } from "../../../components/ui/Prose";
import { Loading } from "../../../components/ui/States";
import { formatAssistantTokenUsage, formatTokenSpeed, tokenSpeedTone } from "../../../helpers";
import { t } from "../../../i18n";
import { voiceProviderText } from "../../../message-voice";
import { sessionMediaUrl } from "../../../session-media";
import { shownAccount } from "../../../stores/account-store";
import { showThinkingTail } from "../../../ws/shared";
import { Markdown } from "./Markdown";
import { FileCard, VoicePlayer } from "./media";
import { assistantMessageMenu, userMessageMenu } from "./message-menu";
import type { AssistantItem, AssistantUsage, DomItem, NoticeItem, ThinkingItem, UserItem } from "./model";
import { ReplyActions } from "./ReplyActions";
import { ErrorLine } from "./ThreadError";
import { UserActions } from "./UserActions";
import { VersionSwitch } from "./VersionSwitch";

/** Where a message typed in another app came from: "via telegram · @ada". */
function ChannelNote({ channel }: { channel: ChannelFooterInfo }) {
	const who = channel.username ? `@${channel.username}` : channel.sender_name;
	const label = [channel.channel_type || t("chat:delivery.unknownChannel"), who].filter(Boolean).join(" \u00b7 ");
	return (
		<div className="msg-note" data-testid="channel-note">
			{channel.message_kind === "voice" ? <Icon name="mic" size="sm" /> : null}
			<span>{t("chat:viaChannel", { label })}</span>
		</div>
	);
}

interface UserMessageProps {
	item: UserItem;
	sessionKey: string;
}

export function UserMessage({ item, sessionKey }: UserMessageProps) {
	const hasText = item.text.trim().length > 0;
	return (
		<div className="msg-user-group">
			<div
				className="msg user"
				data-item-id={item.id}
				data-history-index={item.historyIndex}
				{...contextMenuTrigger(() => userMessageMenu(item, sessionKey))}
			>
				{item.audioSrc ? <VoicePlayer src={item.audioSrc} /> : null}
				{hasText ? (
					<Prose className="msg-prose">
						<Markdown text={item.text} />
					</Prose>
				) : null}
				{item.images.length > 0 ? (
					<div className="msg-images">
						{item.images.map((img) => (
							<img key={img.dataUrl} className="msg-image-thumb" src={img.dataUrl} alt={img.name} />
						))}
					</div>
				) : null}
				{item.documents.map((doc) => (
					<FileCard
						key={doc.stored_filename || doc.url}
						sessionKey={sessionKey}
						src={doc.url || sessionMediaUrl(sessionKey, doc.stored_filename)}
						name={doc.display_name || doc.stored_filename}
						mimeType={doc.mime_type}
						sizeBytes={doc.size_bytes}
					/>
				))}
				{item.channel ? <ChannelNote channel={item.channel} /> : null}
				{item.footnote ? <div className="msg-note">{item.footnote}</div> : null}
			</div>
			<div className="msg-user-footer">
				<VersionSwitch item={item} sessionKey={sessionKey} />
				<UserActions item={item} sessionKey={sessionKey} />
			</div>
		</div>
	);
}

interface ReasoningBlockProps {
	text: string | undefined;
	durationMs?: number;
}

/** What the model thought before the next step, collapsed once that step starts. */
export function ReasoningBlock({ text, durationMs }: ReasoningBlockProps) {
	const normalized = (text || "").trim();
	if (!normalized) return null;
	const seconds = durationMs ? Math.max(1, Math.round(durationMs / 1000)) : 0;
	const label = seconds ? t("chat:a11y.thoughtFor", { seconds }) : t("chat:a11y.reasoning");
	return (
		<Disclosure
			className="msg-reasoning"
			data-testid="reasoning"
			label={
				<span className="msg-reasoning-label">
					<Icon name="brain" size="sm" />
					{label}
				</span>
			}
		>
			<div className="msg-reasoning-body">{normalized}</div>
		</Disclosure>
	);
}

interface UsageFooterProps {
	usage?: AssistantUsage;
	replyMedium?: string;
	createdAt?: number;
	showTime: boolean;
}

export function UsageFooter({ usage, replyMedium, createdAt, showTime }: UsageFooterProps) {
	if (!(usage?.model || (showTime && createdAt))) return null;
	let label = "";
	if (usage?.model) {
		label = usage.provider ? `${usage.provider} / ${usage.model}` : usage.model;
		const account = shownAccount(usage.provider, { id: usage.accountId, label: usage.accountLabel });
		if (account) label += ` \u00b7 ${account}`;
		if (usage.inputTokens || usage.outputTokens) {
			label += ` \u00b7 ${formatAssistantTokenUsage(usage.inputTokens, usage.outputTokens, usage.cacheReadTokens)}`;
		}
	}
	const speed = usage ? formatTokenSpeed(usage.outputTokens, usage.durationMs) : null;
	const tone = usage ? tokenSpeedTone(usage.outputTokens, usage.durationMs) : null;
	return (
		<div className="msg-model-footer">
			{label ? <span>{label}</span> : null}
			{speed ? (
				<span className={`msg-token-speed${tone ? ` msg-token-speed-${tone}` : ""}`}>{` \u00b7 ${speed}`}</span>
			) : null}
			{replyMedium === "voice" || replyMedium === "text" ? (
				<Badge size="sm" outline>
					{t(replyMedium === "voice" ? "chat:msgVoice.spoken" : "chat:msgVoice.written")}
				</Badge>
			) : null}
			{showTime && createdAt ? (
				<span className="msg-footer-time">
					{" \u00b7 "}
					<time className="msg-footer-time" data-epoch-ms={String(createdAt)}>
						{new Date(createdAt).toISOString()}
					</time>
				</span>
			) : null}
		</div>
	);
}

interface AssistantMessageProps {
	item: AssistantItem;
	sessionKey: string;
	isLast: boolean;
}

export function AssistantMessage({ item, sessionKey, isLast }: AssistantMessageProps) {
	const hasText = item.text.trim().length > 0;
	return (
		<>
			<ReasoningBlock text={item.reasoning} durationMs={item.reasoningMs} />
			<div
				className={`msg assistant${item.streaming ? " streaming" : ""}`}
				data-item-id={item.id}
				data-history-index={item.historyIndex}
				data-run-id={item.runId}
				{...(item.final ? contextMenuTrigger(() => assistantMessageMenu(item, sessionKey)) : {})}
			>
				{item.audioSrc ? <VoicePlayer src={item.audioSrc} autoplay={item.audioAutoplay === true} /> : null}
				{hasText ? (
					<Prose className="msg-prose">
						<Markdown text={item.text} streaming={item.streaming} />
					</Prose>
				) : null}
				{item.final && item.audioWarning ? (
					<Notice compact tone="warn" data-testid="voice-warning">
						{item.audioWarning}
					</Notice>
				) : null}
				{item.final ? (
					<div className="msg-footer">
						<ReplyActions item={item} sessionKey={sessionKey} />
						<UsageFooter
							usage={item.usage}
							replyMedium={item.replyMedium}
							createdAt={item.createdAt}
							showTime={isLast}
						/>
						{item.ttsProvider ? (
							<div className="msg-note" data-testid="voice-provider">
								{voiceProviderText(item.ttsProvider)}
							</div>
						) : null}
					</div>
				) : null}
			</div>
		</>
	);
}

export function NoticeMessage({ item }: { item: NoticeItem }) {
	if (item.level === "error") return <ErrorLine text={item.text} itemId={item.id} />;
	return (
		<div className="msg system system-notice" data-item-id={item.id} data-testid={item.testId ?? "thread-notice"}>
			{item.tone ? <StatusDot tone={item.tone} /> : null}
			{item.markdown ? (
				<Prose size="sm" className="notice-prose">
					<Markdown text={item.text} />
				</Prose>
			) : (
				item.text
			)}
		</div>
	);
}

/** The last thing of the thread while a run has nothing else to show, or while a session loads. */
export function ThinkingIndicator({ item }: { item: ThinkingItem }) {
	const textRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (textRef.current) showThinkingTail(textRef.current);
	}, [item.text]);
	if (item.tone === "loading") {
		return (
			<Loading
				id="sessionLoadIndicator"
				className="thread-loading"
				label={item.text || t("chat:a11y.loadingSession")}
			/>
		);
	}
	return (
		<div className="thread-thinking" id="thinkingIndicator">
			{item.text ? (
				<div ref={textRef} className="thinking-text">
					{item.text}
				</div>
			) : (
				<Loading label={t("chat:thinking")} />
			)}
		</div>
	);
}

export function DomSlot({ item }: { item: DomItem }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const host = ref.current;
		if (host && item.node.parentNode !== host) host.replaceChildren(item.node);
	}, [item.node]);
	return <div ref={ref} className="contents" data-item-id={item.id} />;
}
