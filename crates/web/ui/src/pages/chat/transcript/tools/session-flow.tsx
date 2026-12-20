// ── Chapters, next step box, session proposals ──────────────
//
// The agent's `mark_chapter`, `wrap_up` and `propose_session` calls render
// as part of the conversation rather than as tool cards.

import { computed, signal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { Actions, Card } from "../../../../components/ui/Card";
import { Disclosure } from "../../../../components/ui/Disclosure";
import { MenuButton, type MenuSpec } from "../../../../components/ui/Menu";
import { tipAttributes } from "../../../../components/ui/Tooltip";
import { sendRpc } from "../../../../helpers";
import { useTranslation } from "../../../../i18n";
import { withReason } from "../../../../refusal";
import { switchSession } from "../../../../sessions";
import { sessionChapters } from "../../../../sessions/session-chapters";
import { ensureHistoryLoadedToIndex } from "../../../../sessions/session-history";
import { sessionStore } from "../../../../stores/session-store";
import { showToast } from "../../../../ui";
import { dispatchChatMessage } from "../../chat-send";
import { keepFocusAfter } from "../../keep-focus-after";
import { CHANGES_PANE } from "../../panes/mount";
import { openPane } from "../../panes/store";
import type { ToolItem, TranscriptItem } from "../model";
import { transcriptItems } from "../store";
import { showInThread } from "../thread-scroll";
import { getLastShown, windowAroundIndex } from "../transcript-window";

const CHAPTER_TOOL = "mark_chapter";
const WRAP_UP_TOOL = "wrap_up";
const PROPOSE_TOOL = "propose_session";
const FLOW_TOOLS = new Set([CHAPTER_TOOL, WRAP_UP_TOOL, PROPOSE_TOOL]);

/** A finished call of one of these tools, rendered by this module. */
export function isFlowItem(item: TranscriptItem): boolean {
	return item.kind === "tool" && FLOW_TOOLS.has(item.name) && item.status === "ok";
}

function field(item: ToolItem, name: string): string {
	const result = item.result as Record<string, unknown> | undefined;
	const value = result?.[name] ?? item.args[name];
	return typeof value === "string" ? value : "";
}

// ── Chapters ────────────────────────────────────────────────

function chapterHeadingId(itemId: string): string {
	return `chapter-${itemId}`;
}

function isChapterItem(item: TranscriptItem): item is ToolItem {
	return item.kind === "tool" && isFlowItem(item) && item.name === CHAPTER_TOOL;
}

function ChapterDivider({ item }: { item: ToolItem }): VNode {
	const title = field(item, "title");
	const summary = field(item, "summary");
	return (
		<h3 className="chapter-divider" id={chapterHeadingId(item.id)} {...tipAttributes(summary, title)}>
			<span>{title}</span>
		</h3>
	);
}

interface TocChapter {
	/** Stable key for the menu row. */
	key: string;
	title: string;
	/** Where the heading sits in the whole history, when known. */
	index?: number;
	/** The loaded tool item's id, when its divider is in the thread already. */
	itemId?: string;
}

/**
 * Every chapter of the session, loaded or not: the server's full list (so the
 * table of contents is complete even when only a page of the thread is loaded),
 * overlaid with the chapters drawn in the thread (which carry the exact divider
 * to scroll to, and include any marked live that the server has not sent yet).
 */
const tocChapters = computed<TocChapter[]>(() => {
	const activeKey = sessionStore.activeSessionKey.value;
	const byIndex = new Map<number, TocChapter>();
	for (const mark of sessionChapters.value.get(activeKey) ?? []) {
		byIndex.set(mark.index, { key: `idx-${mark.index}`, title: mark.title, index: mark.index });
	}
	const live: TocChapter[] = [];
	for (const item of transcriptItems.value) {
		if (!isChapterItem(item)) continue;
		const title = field(item, "title");
		if (item.historyIndex === undefined) {
			live.push({ key: item.id, title, itemId: item.id });
		} else {
			byIndex.set(item.historyIndex, {
				key: `idx-${item.historyIndex}`,
				title,
				index: item.historyIndex,
				itemId: item.id,
			});
		}
	}
	const indexed = [...byIndex.values()].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
	return [...indexed, ...live];
});

/**
 * Takes the reader to a chapter. Loads the page that holds it when needed, then
 * mounts the render window around it (a long thread renders only a window), and
 * scrolls to its divider once the next frame has drawn it.
 */
async function goToChapter(chapter: TocChapter): Promise<void> {
	if (chapter.itemId === undefined && chapter.index !== undefined) {
		await ensureHistoryLoadedToIndex(sessionStore.activeSessionKey.value, chapter.index);
	}
	const shown = getLastShown();
	const pos = shown.findIndex(
		(item) =>
			(chapter.itemId !== undefined && item.id === chapter.itemId) ||
			(chapter.index !== undefined && "historyIndex" in item && item.historyIndex === chapter.index),
	);
	// When the thread is windowed, mount the window around the chapter first.
	if (pos >= 0) windowAroundIndex(shown, pos);
	const itemId = pos >= 0 ? shown[pos].id : chapter.itemId;
	if (itemId === undefined) return;
	// The window re-renders on the next frame; scroll once the divider is mounted.
	requestAnimationFrame(() => {
		const heading = document.getElementById(chapterHeadingId(itemId));
		if (heading) showInThread(heading, "start");
	});
}

/** Floating list of the session's chapters; picking one scrolls to it. */
export function ChapterToc(): VNode | null {
	const { t } = useTranslation("chat");
	const list = tocChapters.value;
	if (list.length === 0) return null;
	const label = t("chapters.label");
	const count = t("chapters.count", { count: list.length });
	const menu = (): MenuSpec => ({
		label,
		items: list.map((chapter) => ({
			id: chapter.key,
			label: chapter.title,
			onSelect: () => void goToChapter(chapter),
		})),
	});
	return (
		<nav className="chapter-toc" aria-label={label}>
			<MenuButton getMenu={menu} label={count} icon="list-plus">
				{count}
			</MenuButton>
		</nav>
	);
}

// ── Next step box ───────────────────────────────────────────

interface NextStepButton {
	label: string;
	action?: "commit" | "create_pr";
}

function buttons(item: ToolItem): NextStepButton[] {
	const result = item.result as { actions?: unknown } | undefined;
	if (!Array.isArray(result?.actions)) return [];
	return result.actions.filter(
		(button): button is NextStepButton =>
			typeof button === "object" && button !== null && typeof (button as NextStepButton).label === "string",
	);
}

/** The last wrap-up, if the user has not written since: it shows under the last message. */
export function currentWrapUp(items: TranscriptItem[]): ToolItem | null {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind === "user") return null;
		if (item.kind === "tool" && isFlowItem(item) && item.name === WRAP_UP_TOOL) return item;
	}
	return null;
}

interface NextStepBoxProps {
	item: ToolItem;
	sessionKey: string;
	/** The live box with its question and buttons, rather than a past recap. */
	current?: boolean;
}

export function NextStepBox({ item, sessionKey, current = false }: NextStepBoxProps): VNode | null {
	const { t } = useTranslation("chat");
	const replying = sessionStore.getByKey(sessionKey)?.replying.value === true;
	const recap = field(item, "recap");
	const ask = field(item, "ask");
	if (current && replying) return null;
	if (!current) {
		return (
			<div className="next-step next-step--past" data-testid="past-recap">
				<p>
					<strong>{t("nextStep.recap")}</strong> {recap}
				</p>
			</div>
		);
	}
	const press = (button: NextStepButton): void => {
		if (button.action) {
			openPane(CHANGES_PANE);
			return;
		}
		void keepFocusAfter(() => void dispatchChatMessage({ sessionKey, text: button.label }));
	};
	const actions = ask ? buttons(item) : [];
	return (
		<section className="next-step" data-testid="next-step" aria-label={t("nextStep.label")}>
			<p>{recap}</p>
			{ask && <p className="next-step-ask">{ask}</p>}
			{actions.length > 0 && (
				<Actions>
					{actions.map((button, index) => (
						<Button
							key={button.label}
							size="sm"
							variant={index === 0 ? "primary" : undefined}
							onClick={() => press(button)}
						>
							{button.label}
						</Button>
					))}
				</Actions>
			)}
		</section>
	);
}

// ── Session proposals ───────────────────────────────────────

/** Sessions started from proposals, per proposing session and tool call id. */
const startedProposals = signal<Record<string, Record<string, string>>>({});
const loading = new Set<string>();

async function loadStarted(sessionKey: string): Promise<void> {
	if (loading.has(sessionKey)) return;
	loading.add(sessionKey);
	const res = await sendRpc<{ started: Record<string, string> }>("sessions.proposals", { key: sessionKey });
	loading.delete(sessionKey);
	if (res.ok && res.payload) {
		startedProposals.value = { ...startedProposals.value, [sessionKey]: res.payload.started };
	}
}

function ChildStatus({ childKey }: { childKey: string }): VNode | null {
	const { t } = useTranslation("chat");
	const child = sessionStore.getByKey(childKey);
	if (!child) return null;
	if (child.replying.value) {
		return (
			<Badge tone="agent" dot="live">
				{t("proposal.running")}
			</Badge>
		);
	}
	const unread = child.localUnread.value || child.badgeCount.value > (child.lastSeenMessageCount || 0);
	return <Badge tone={unread ? "accent" : "neutral"}>{unread ? t("proposal.unread") : t("proposal.idle")}</Badge>;
}

interface ProposalCardProps {
	item: ToolItem;
	sessionKey: string;
}

function ProposalCard({ item, sessionKey }: ProposalCardProps): VNode {
	const { t } = useTranslation("chat");
	const [starting, setStarting] = useState(false);
	const known = startedProposals.value[sessionKey];
	useEffect(() => {
		if (!known) void loadStarted(sessionKey);
	}, [sessionKey, known]);
	const childKey = known?.[item.toolCallId];
	const title = field(item, "title");
	const brief = field(item, "brief");

	const start = async (): Promise<void> => {
		setStarting(true);
		const res = await sendRpc<{ sessionKey: string }>("sessions.start_proposal", {
			key: sessionKey,
			toolCallId: item.toolCallId,
		});
		setStarting(false);
		if (!(res.ok && res.payload)) {
			showToast(withReason(t("proposal.failed"), res.error), "error");
			return;
		}
		startedProposals.value = {
			...startedProposals.value,
			[sessionKey]: { ...(known ?? {}), [item.toolCallId]: res.payload.sessionKey },
		};
	};

	return (
		<Card
			icon="fork"
			title={title}
			actions={childKey ? <ChildStatus childKey={childKey} /> : undefined}
			aria-label={t("proposal.label", { title })}
		>
			<Disclosure label={t("proposal.brief")}>
				<p className="proposal-brief">{brief}</p>
			</Disclosure>
			<Actions>
				{childKey ? (
					<Button size="sm" onClick={() => switchSession(childKey)}>
						{t("proposal.open")}
					</Button>
				) : (
					<Button size="sm" variant="primary" busy={starting} onClick={() => void start()}>
						{t("proposal.start")}
					</Button>
				)}
			</Actions>
		</Card>
	);
}

/** The component for a finished flow tool call. */
export function FlowItem({ item, sessionKey }: { item: ToolItem; sessionKey: string }): VNode | null {
	switch (item.name) {
		case CHAPTER_TOOL:
			return <ChapterDivider item={item} />;
		case WRAP_UP_TOOL:
			if (item === currentWrapUp(transcriptItems.value)) return null;
			return <NextStepBox item={item} sessionKey={sessionKey} />;
		case PROPOSE_TOOL:
			return <ProposalCard item={item} sessionKey={sessionKey} />;
		default:
			return null;
	}
}
