// ── What the model gets, in full: two dialogs of the session menu ──

import { signal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, type BadgeProps } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { CopyButton } from "../../components/ui/CopyButton";
import { Dialog } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { formatNumber } from "../../format";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import { useFailure } from "../../outcomes";
import { withReason } from "../../refusal";
import type { RpcError } from "../../types";
import {
	type ContextData,
	ContextParts,
	charsText,
	type PromptMemoryData,
	promptMemoryOrigin,
	promptMemorySummary,
} from "./ContextCard";
import { Note } from "./thread-card";

interface ContextMessage {
	role?: string;
	content?: unknown;
	tool_calls?: ContextToolCall[];
	tool_call_id?: string;
}

interface ContextToolCall {
	id?: string;
	function?: { name?: string; arguments?: string };
}

interface WorkspaceFile {
	name?: string;
	truncated?: boolean;
	original_chars?: number;
	limit_chars?: number;
	truncated_chars?: number;
}

interface FullContext {
	messages?: ContextMessage[];
	llmOutputs?: unknown[];
	messageCount?: number;
	systemPromptChars?: number;
	totalChars?: number;
	truncated?: boolean;
	workspaceFiles?: WorkspaceFile[];
	promptMemory?: PromptMemoryData | null;
}

const openDialog = signal<"debug" | "full" | null>(null);
/** Goes up when the context of the session has changed. */
const contextVersion = signal(0);

export function openDebugContext(): void {
	openDialog.value = "debug";
}

export function openFullContext(): void {
	openDialog.value = "full";
}

export function closeContextDialogs(): void {
	openDialog.value = null;
}

/** After a turn, when the full context is on screen. */
export function maybeRefreshFullContext(): void {
	if (openDialog.value === "full") contextVersion.value += 1;
}

type Loaded<T> = { data?: T; refusal?: RpcError | { message: string } };

/** Asks again when the context changes, and shows the last answer meanwhile. */
function useContextCall<T>(method: string): Loaded<T> {
	const [loaded, setLoaded] = useState<Loaded<T>>({});
	const version = contextVersion.value;
	useEffect(() => {
		let current = true;
		void sendRpc<T>(method, {}).then((response) => {
			if (!current) return;
			const { ok, payload, error } = response;
			setLoaded(ok && payload ? { data: payload } : { refusal: error ?? { message: t("common:errors.unknown") } });
		});
		return () => {
			current = false;
		};
	}, [method, version]);
	return loaded;
}

function DebugContext(): VNode {
	const { t: chatT } = useTranslation("chat");
	const { data, refusal } = useContextCall<ContextData>("chat.context");
	if (refusal) return <Notice tone="error">{withReason(chatT("page.contextFailed"), refusal)}</Notice>;
	return data ? <ContextParts data={data} /> : <Loading label={chatT("slash.loadingContext")} />;
}

// ── Messages ─────────────────────────────────────────────────

const ROLE_TONES: Record<string, BadgeProps["tone"]> = {
	system: "accent",
	user: "ok",
	assistant: "info",
};

function roleName(role: string): string {
	return role in ROLE_TONES || role === "tool" ? t(`chat:fullContext.role.${role}`) : role;
}

function contentText(content: unknown): string {
	if (content === undefined || content === null) return "";
	return typeof content === "string" ? content : JSON.stringify(content, null, 2);
}

function messageDetail(message: ContextMessage, text: string): string {
	const calls = message.tool_calls?.length ?? 0;
	return [
		text ? charsText(text.length) : "",
		calls > 0 ? t("chat:fullContext.toolCalls", { count: calls }) : "",
		message.role === "tool" && message.tool_call_id ? `ID ${message.tool_call_id}` : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function prettyJson(text: string): string {
	try {
		return JSON.stringify(JSON.parse(text), null, 2);
	} catch {
		return text;
	}
}

function ToolCall({ call }: { call: ContextToolCall }): VNode {
	const name = call.function?.name || t("common:labels.unknown");
	return (
		<CodeBlock
			showLabel
			wrap
			label={call.id ? `${name} · ${call.id}` : name}
			text={prettyJson(call.function?.arguments || "{}")}
		/>
	);
}

interface MessageProps {
	message: ContextMessage;
	index: number;
}

function Message({ message, index }: MessageProps): VNode {
	const role = message.role || "unknown";
	const text = contentText(message.content);
	return (
		<Disclosure
			// The system prompt is long, and the same in every turn.
			defaultOpen={index !== 0}
			label={
				<>
					<Badge size="sm" tone={ROLE_TONES[role] ?? "neutral"}>
						{roleName(role)}
					</Badge>
					<span className="text-xs text-ink-muted">{`#${index}`}</span>
					<span className="min-w-0 text-xs text-ink-muted">{messageDetail(message, text)}</span>
				</>
			}
		>
			{text ? <CodeBlock wrap label={`${roleName(role)} #${index}`} text={text} /> : null}
			{(message.tool_calls ?? []).map((call, position) => (
				<ToolCall key={call.id ?? position} call={call} />
			))}
		</Disclosure>
	);
}

// ── Full context ─────────────────────────────────────────────

/** The messages as one text, to paste in an issue. */
function messagesText(messages: ContextMessage[]): string {
	return messages
		.map(({ role, content, tool_calls = [] }) => {
			const calls = tool_calls.map(
				(call) => `[tool_call: ${call.function?.name || "?"} ${call.function?.arguments || ""}]`,
			);
			return `[${role}] ${[typeof content === "string" ? content : JSON.stringify(content), ...calls].join("\n")}`;
		})
		.join("\n");
}

function downloadMessages(messages: ContextMessage[]): void {
	const lines = messages.map((message) => JSON.stringify(message));
	const url = URL.createObjectURL(new Blob([`${lines.join("\n")}\n`], { type: "application/x-jsonlines" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `context-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.jsonl`;
	link.click();
	URL.revokeObjectURL(url);
}

function cutFiles(context: FullContext): string[] {
	if (!context.truncated) return [];
	return (context.workspaceFiles ?? [])
		.filter((file) => file.truncated)
		.map((file) =>
			t("chat:fullContext.fileCut", {
				name: file.name || t("chat:fullContext.workspaceFile"),
				chars: formatNumber(file.original_chars ?? 0),
				limit: formatNumber(file.limit_chars ?? 0),
				cut: formatNumber(file.truncated_chars ?? 0),
			}),
		);
}

function PromptMemory({ memory }: { memory: PromptMemoryData }): VNode {
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useFailure();
	async function refresh(): Promise<void> {
		setBusy(true);
		setFailure(null);
		const response = await sendRpc("chat.prompt_memory.refresh", {});
		setBusy(false);
		if (response.ok) maybeRefreshFullContext();
		else setFailure(withReason(t("chat:page.pmRefreshFailed"), response.error));
	}
	return (
		<>
			<Notice
				compact
				tone="neutral"
				title={t("chat:page.pmSummary", { summary: promptMemorySummary(memory) })}
				actions={
					memory.mode === "frozen-at-session-start" ? (
						<Button size="sm" icon="refresh" busy={busy} onClick={refresh}>
							{t("chat:page.refreshMemory")}
						</Button>
					) : undefined
				}
			>
				{promptMemoryOrigin(memory)}
			</Notice>
			{failure ? (
				<Notice compact tone="error">
					{failure}
				</Notice>
			) : null}
		</>
	);
}

function FullContextView({ context }: { context: FullContext }): VNode {
	const [showsOutputs, setShowsOutputs] = useState(false);
	const { messages = [], llmOutputs = [], promptMemory } = context;
	const outputs = JSON.stringify(llmOutputs, null, 2);
	const cut = cutFiles(context);
	const copied = (): string => {
		const text = messagesText(messages);
		return showsOutputs ? `LLM output:\n${outputs}\n\nContext:\n${text}` : text;
	};
	return (
		<>
			<Note>
				{t("chat:page.fullHeader", {
					messages: formatNumber(context.messageCount ?? messages.length),
					prompt: formatNumber(context.systemPromptChars ?? 0),
					total: formatNumber(context.totalChars ?? 0),
				})}
			</Note>
			<Actions>
				<CopyButton text={copied} />
				<Button size="sm" icon="download" onClick={() => downloadMessages(messages)}>
					{t("settings:files.download")}
				</Button>
				<Button size="sm" onClick={() => setShowsOutputs(!showsOutputs)}>
					{showsOutputs ? t("chat:page.hideLlmOutput") : t("chat:page.llmOutput")}
				</Button>
			</Actions>
			{promptMemory ? <PromptMemory memory={promptMemory} /> : null}
			{cut.length > 0 ? (
				<Notice tone="warn">
					{cut.map((line) => (
						<div key={line}>{line}</div>
					))}
				</Notice>
			) : null}
			{showsOutputs ? (
				<CodeBlock
					showLabel
					wrap
					copy={false}
					id="fullContextLlmOutput"
					label={t("chat:fullContext.outputs", { count: llmOutputs.length })}
					text={outputs}
				/>
			) : null}
			{messages.map((message, index) => (
				<Message key={index} message={message} index={index} />
			))}
		</>
	);
}

function FullContextPanel(): VNode {
	const { t: chatT } = useTranslation("chat");
	const { data, refusal } = useContextCall<FullContext>("chat.full_context");
	let content: ComponentChildren;
	if (refusal) content = <Notice tone="error">{withReason(chatT("page.buildFailed"), refusal)}</Notice>;
	else if (data) content = <FullContextView context={data} />;
	else content = <Loading label={chatT("page.buildingContext")} />;
	return (
		<div id="fullContextPanel" className="flex min-w-0 flex-col gap-4">
			{content}
		</div>
	);
}

export function ContextDialogs(): VNode {
	const { t: chatT } = useTranslation("chat");
	return (
		<>
			<Dialog
				id="debugModal"
				size="xl"
				open={openDialog.value === "debug"}
				title={chatT("menu.debugContext")}
				onClose={closeContextDialogs}
			>
				<DebugContext />
			</Dialog>
			<Dialog
				id="fullContextModal"
				size="xl"
				open={openDialog.value === "full"}
				title={chatT("menu.fullContext")}
				onClose={closeContextDialogs}
			>
				<FullContextPanel />
			</Dialog>
		</>
	);
}
