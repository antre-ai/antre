// ── Transcript message components ───────────────────────────
//
// Class names match the markup the imperative renderer produced (`.msg`,
// `.msg-model-footer`, `.msg-action-bar`, ...) so existing CSS applies.
// Leaf widgets that still build their own DOM (audio player, document card,
// action bar) are mounted into dedicated slots so Preact never diffs them.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { appendChannelFooter } from "../../../chat-ui";
import { contextMenuTrigger } from "../../../components/ContextMenu";
import {
	formatAssistantTokenUsage,
	formatTokenSpeed,
	renderAudioPlayer,
	renderDocument,
	tokenSpeedTone,
} from "../../../helpers";
import { t } from "../../../i18n";
import { appendMessageActions } from "../../../message-actions";
import { upsertTtsProviderFooter } from "../../../message-voice";
import { shownAccount } from "../../../stores/account-store";
import { showThinkingTail } from "../../../ws/shared";
import { Markdown } from "./Markdown";
import { assistantMessageMenu, userMessageMenu } from "./message-menu";
import type { AssistantItem, AssistantUsage, DomItem, NoticeItem, ThinkingItem, UserItem } from "./model";
import { UserActions } from "./UserActions";
import { VersionSwitch } from "./VersionSwitch";

/** Runs `mount` once on a slot element; the slot content is owned by `mount`. */
function ImperativeSlot({ mount, deps }: { mount: (el: HTMLElement) => void; deps: unknown[] }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.textContent = "";
		mount(el);
		// biome-ignore lint/correctness/useExhaustiveDependencies: callers pass the inputs `mount` reads.
	}, deps);
	return <div ref={ref} className="contents" />;
}

function documentMediaSrc(sessionKey: string, storedName: string, url?: string): string {
	if (url) return url;
	if (!storedName) return "#";
	return `/api/sessions/${encodeURIComponent(sessionKey)}/media/${encodeURIComponent(storedName)}`;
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
				{item.audioSrc ? (
					<ImperativeSlot mount={(el) => renderAudioPlayer(el, item.audioSrc as string)} deps={[item.audioSrc]} />
				) : null}
				{hasText ? (
					<div className={item.audioSrc ? "mt-2" : "contents"}>
						<Markdown text={item.text} />
					</div>
				) : null}
				{item.images.length > 0 ? (
					<div className="msg-image-row">
						{item.images.map((img) => (
							<img key={img.dataUrl} className="msg-image-thumb" src={img.dataUrl} alt={img.name} />
						))}
					</div>
				) : null}
				{item.documents.length > 0 ? (
					<ImperativeSlot
						mount={(el) => {
							for (const doc of item.documents) {
								const src = documentMediaSrc(sessionKey, doc.stored_filename, doc.url);
								renderDocument(el, src, doc.display_name || doc.stored_filename, doc.mime_type, doc.size_bytes);
							}
						}}
						deps={[item.documents, sessionKey]}
					/>
				) : null}
				{item.channel ? (
					<ImperativeSlot
						mount={(el) => appendChannelFooter(el, item.channel as NonNullable<UserItem["channel"]>)}
						deps={[item.channel]}
					/>
				) : null}
				{item.footnote ? <div className="msg-model-footer">{item.footnote}</div> : null}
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
	return (
		<details className="msg-reasoning">
			<summary className="msg-reasoning-summary an-thinking">
				<span className="an-i an-i-brain an-i--sm" aria-hidden="true" />
				{seconds ? t("chat:a11y.thoughtFor", { seconds }) : t("chat:a11y.reasoning")}
				<span className="an-i an-i-chevron-right an-i--sm msg-reasoning-chevron" aria-hidden="true" />
			</summary>
			<div className="msg-reasoning-body an-thinking__tail">{normalized}</div>
		</details>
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
				<span className="reply-medium-badge">{replyMedium}</span>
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
	/** Extra controls rendered after the action bar (rewind, regenerate). */
	children?: ComponentChildren;
}

export function AssistantMessage({ item, sessionKey, isLast, children }: AssistantMessageProps) {
	const hasText = item.text.trim().length > 0;
	const ref = useRef<HTMLDivElement>(null);
	const actionsRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (ref.current && item.ttsProvider) upsertTtsProviderFooter(ref.current, item.ttsProvider);
	}, [item.ttsProvider]);
	// The action buttons are still built imperatively, into their slot.
	useLayoutEffect(() => {
		const host = ref.current;
		const slot = actionsRef.current;
		if (!(host && slot && item.final)) return;
		slot.textContent = "";
		appendMessageActions({
			messageEl: slot,
			hostEl: host,
			sessionKey,
			messageIndex: item.historyIndex,
			text: item.text,
			runId: item.runId,
			hasAudio: !!item.audioSrc,
		});
	}, [item.final, item.historyIndex, item.runId, item.text, sessionKey, item.audioSrc]);
	return (
		<>
			<ReasoningBlock text={item.reasoning} durationMs={item.reasoningMs} />
			<div
				ref={ref}
				className={`msg assistant${item.streaming ? " streaming" : ""}`}
				data-item-id={item.id}
				data-history-index={item.historyIndex}
				data-run-id={item.runId}
				{...(item.final ? contextMenuTrigger(() => assistantMessageMenu(item, sessionKey)) : {})}
			>
				{item.audioSrc ? (
					<ImperativeSlot
						mount={(el) => renderAudioPlayer(el, item.audioSrc as string, item.audioAutoplay === true)}
						deps={[item.audioSrc]}
					/>
				) : null}
				{hasText ? (
					<div className={item.audioSrc ? "mt-2" : "contents"}>
						<Markdown text={item.text} streaming={item.streaming} />
					</div>
				) : null}
				{item.final && item.audioWarning ? (
					<div className="voice-error-result msg-voice-warning">{item.audioWarning}</div>
				) : null}
				{item.final ? (
					<div className="msg-footer">
						<div ref={actionsRef} className="contents" />
						<UsageFooter
							usage={item.usage}
							replyMedium={item.replyMedium}
							createdAt={item.createdAt}
							showTime={isLast}
						/>
					</div>
				) : null}
				{children}
			</div>
		</>
	);
}

export function NoticeMessage({ item }: { item: NoticeItem }) {
	const className = `msg ${item.level}${item.level === "system" ? " system-notice" : ""}${item.className ? ` ${item.className}` : ""}`;
	if (item.markdown) {
		return (
			<div className={className} data-item-id={item.id} role={item.level === "error" ? "alert" : undefined}>
				<Markdown text={item.text} />
			</div>
		);
	}
	return (
		<div className={className} data-item-id={item.id} role={item.level === "error" ? "alert" : undefined}>
			{item.text}
		</div>
	);
}

export function ThinkingIndicator({ item }: { item: ThinkingItem }) {
	const textRef = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		if (textRef.current) showThinkingTail(textRef.current);
	}, [item.text]);
	const loading = item.tone === "loading";
	return (
		<div
			className={`msg assistant thinking${loading ? " session-loading" : ""}`}
			id={loading ? "sessionLoadIndicator" : "thinkingIndicator"}
		>
			{item.text && !loading ? (
				<span ref={textRef} className="thinking-text">
					{item.text}
				</span>
			) : (
				<span className="thinking-dots">
					<span />
					<span />
					<span />
				</span>
			)}
			{loading ? <span className="session-loading-label">{item.text || t("chat:a11y.loadingSession")}</span> : null}
		</div>
	);
}

export function DomSlot({ item }: { item: DomItem }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const host = ref.current;
		if (!host) return;
		if (item.node.parentNode !== host) host.appendChild(item.node);
	}, [item.node]);
	return <div ref={ref} className="contents" data-item-id={item.id} />;
}
