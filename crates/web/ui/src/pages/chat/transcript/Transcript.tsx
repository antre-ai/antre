// ── Transcript root ─────────────────────────────────────────
//
// Mounted once into `#messages` by the chat page. It renders the store; the
// scroll container, the jump-to-latest button and drag-and-drop stay on
// `#messages` itself.

import { effect } from "@preact/signals";
import { Fragment, render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { isChatAtBottom, scrollChatToBottom, showNewContentIndicator } from "../../../chat-ui";
import { WorkingStatus } from "../../../components/WorkingStatus";
import { ModelCard, modelCardAnchors } from "../../../model-viewer/ModelCard";
import * as S from "../../../state";
import { sessionStore } from "../../../stores/session-store";
import { DesignCard, type DesignCardRef, designCardAnchors } from "../canvas/ArtifactCard";
import { sessionArtifacts } from "../canvas/artifacts";
import { DelegationTray } from "../DelegationTray";
import { QuotaWaitStatus } from "../QuotaWaitStatus";
import { ShellTaskTray } from "../ShellTaskTray";
import { BackgroundTaskCard } from "./BackgroundTaskCard";
import { CompactionDivider } from "./CompactionDivider";
import { GoalTurnMarker } from "./GoalTurnMarker";
import { AssistantMessage, DomSlot, NoticeMessage, ThinkingIndicator, UserMessage } from "./Messages";
import type { ToolItem, TranscriptItem } from "./model";
import { isQuestionItem, QuestionAnswerEntry } from "./QuestionAnswerEntry";
import { SubAgentCard } from "./SubAgentCard";
import { transcriptItems } from "./store";
import { ThreadError } from "./ThreadError";
import { ChapterToc, currentWrapUp, FlowItem, isFlowItem, NextStepBox } from "./tools/session-flow";
import { ToolCallCard, ToolGroup } from "./tools/ToolCallCard";
import { PinnedTaskChecklist } from "./tools/tasks";

const PASSING_KINDS = new Set<TranscriptItem["kind"]>(["thinking", "dom", "notice", "error"]);

function lastSettledIndex(items: TranscriptItem[]): number {
	for (let index = items.length - 1; index >= 0; index--) {
		if (!PASSING_KINDS.has(items[index].kind)) return index;
	}
	return -1;
}

function renderItem(item: TranscriptItem, sessionKey: string, isLast: boolean) {
	switch (item.kind) {
		case "user":
			if (item.origin?.kind === "background_task") {
				return (
					<BackgroundTaskCard key={item.id} notice={item.origin} itemId={item.id} historyIndex={item.historyIndex} />
				);
			}
			if (item.origin?.kind === "sub_agent") {
				return <SubAgentCard key={item.id} notice={item.origin} item={item} />;
			}
			if (item.origin?.kind === "goal") {
				return <GoalTurnMarker key={item.id} notice={item.origin} item={item} />;
			}
			return <UserMessage key={item.id} item={item} sessionKey={sessionKey} />;
		case "assistant":
			return <AssistantMessage key={item.id} item={item} sessionKey={sessionKey} isLast={isLast} />;
		case "tool":
			if (isFlowItem(item)) return <FlowItem key={item.id} item={item} sessionKey={sessionKey} />;
			if (isQuestionItem(item)) return <QuestionAnswerEntry key={item.id} item={item} />;
			return <ToolCallCard key={item.id} item={item} sessionKey={sessionKey} />;
		case "notice":
			return <NoticeMessage key={item.id} item={item} />;
		case "error":
			return <ThreadError key={item.id} item={item} />;
		case "compaction":
			return <CompactionDivider key={item.id} item={item} />;
		case "thinking":
			return <ThinkingIndicator key={item.id} item={item} />;
		case "dom":
			return <DomSlot key={item.id} item={item} />;
		default:
			return null;
	}
}

/** Consecutive tool calls (two or more, nothing between them) become one group. */
function groupToolRuns(items: TranscriptItem[]): (TranscriptItem | ToolItem[])[] {
	const out: (TranscriptItem | ToolItem[])[] = [];
	let run: ToolItem[] = [];
	const flush = () => {
		if (run.length >= 2) out.push(run);
		else out.push(...run);
		run = [];
	};
	for (const item of items) {
		if (item.kind === "tool" && !isFlowItem(item) && !isQuestionItem(item)) {
			run.push(item);
			continue;
		}
		flush();
		out.push(item);
	}
	flush();
	return out;
}

// Whether the view sat at the bottom just before the latest store change.
// Measured when the store changes, before the DOM grows, so a large insert
// (a tool result) still keeps a bottom-anchored view anchored.
let wasAtBottom = true;
let stopBottomTracking: (() => void) | null = null;

function trackBottomBeforeRender(): void {
	stopBottomTracking?.();
	stopBottomTracking = effect(() => {
		void transcriptItems.value;
		wasAtBottom = isChatAtBottom();
	});
}

function followNewContent(): void {
	if (S.chatBatchLoading) return;
	if (S.autoScrollMode === "always" || wasAtBottom) {
		scrollChatToBottom(true);
		return;
	}
	showNewContentIndicator();
}

function cardsAfter(entry: TranscriptItem | ToolItem[], anchors: Map<string, DesignCardRef[]>): DesignCardRef[] {
	const ids = Array.isArray(entry) ? entry.map((item) => item.id) : [entry.id];
	return ids.flatMap((id) => anchors.get(id) ?? []);
}

export function Transcript() {
	const items = transcriptItems.value;
	const sessionKey = sessionStore.activeSessionKey.value || S.activeSessionKey;
	const lastIndex = lastSettledIndex(items);
	const entries = sessionArtifacts.value;
	const anchors = designCardAnchors(items, entries, sessionKey);
	const modelAnchors = modelCardAnchors(items);
	const nextStep = currentWrapUp(items);
	useLayoutEffect(followNewContent, [items]);
	return (
		<>
			<ChapterToc />
			{groupToolRuns(items).map((entry) => {
				const node = Array.isArray(entry) ? (
					<ToolGroup key={`group-${entry[0].id}`} items={entry} sessionKey={sessionKey} />
				) : (
					renderItem(entry, sessionKey, items.indexOf(entry) === lastIndex)
				);
				const cards = cardsAfter(entry, anchors);
				const models = (Array.isArray(entry) ? entry : [entry]).flatMap((item) => modelAnchors.get(item.id) ?? []);
				const anchorId = Array.isArray(entry) ? `group-${entry[0].id}` : entry.id;
				return (
					<Fragment key={anchorId}>
						{node}
						{cards.map((cardRef) => (
							<DesignCard
								key={`card-${cardRef.designId}-${cardRef.runId ?? anchorId}`}
								cardRef={cardRef}
								entries={entries}
							/>
						))}
						{models.map((path) => (
							<ModelCard key={`model-${path}`} sessionKey={sessionKey} path={path} />
						))}
					</Fragment>
				);
			})}
			<div className="thread-status">
				<WorkingStatus withLabel className="thread-working" />
				<QuotaWaitStatus />
				<ShellTaskTray />
				<DelegationTray />
			</div>
			{nextStep && <NextStepBox key={`next-${nextStep.id}`} item={nextStep} sessionKey={sessionKey} current />}
			<PinnedTaskChecklist />
		</>
	);
}

let mountedRoot: HTMLElement | null = null;

/** Render the transcript into a dedicated root inside the scroll container. */
export function mountTranscript(scrollContainer: HTMLElement): HTMLElement {
	const root = document.createElement("div");
	root.id = "transcriptRoot";
	root.className = "contents";
	scrollContainer.prepend(root);
	trackBottomBeforeRender();
	render(<Transcript />, root);
	mountedRoot = root;
	return root;
}

export function unmountTranscript(): void {
	stopBottomTracking?.();
	stopBottomTracking = null;
	if (!mountedRoot) return;
	render(null, mountedRoot);
	mountedRoot.remove();
	mountedRoot = null;
}
