// ── Transcript root ─────────────────────────────────────────
//
// Mounted once into `#messages` by the chat page. It renders the store; the
// scroll container, the jump-to-latest button and drag-and-drop stay on
// `#messages` itself.

import { effect } from "@preact/signals";
import { Fragment, render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { ModelCard, modelCardAnchors } from "../../../model-viewer/ModelCard";
import * as S from "../../../state";
import { approvalsForSession } from "../../../stores/approval-store";
import { questionsForSession } from "../../../stores/question-store";
import { sessionStore } from "../../../stores/session-store";
import { DesignCard, type DesignCardRef, designCardAnchors } from "../canvas/ArtifactCard";
import { sessionArtifacts } from "../canvas/artifacts";
import { BackgroundTaskCard } from "./BackgroundTaskCard";
import { CompactionDivider } from "./CompactionDivider";
import { isThreadEmpty, shownItems, THREAD_EMPTY_CLASS } from "./empty-state";
import { GoalTurnMarker } from "./GoalTurnMarker";
import { HookOutput } from "./HookOutput";
import { AssistantMessage, DomSlot, NoticeMessage, SessionLoading, UserMessage } from "./Messages";
import { THINKING_ITEM_ID, type ToolItem, type TranscriptItem } from "./model";
import { isQuestionItem, QuestionAnswerEntry } from "./QuestionAnswerEntry";
import { RunStatus } from "./RunStatus";
import { SessionMessageRow } from "./SessionMessageRow";
import { SubAgentCard } from "./SubAgentCard";
import { getItem, transcriptItems } from "./store";
import { OlderMessagesFailure, ThreadError } from "./ThreadError";
import { followNewContent, followThreadSize, noteEndBeforeRender } from "./thread-scroll";
import { ChapterToc, currentWrapUp, FlowItem, isFlowItem, NextStepBox } from "./tools/session-flow";
import { ToolCallCard, ToolGroup } from "./tools/ToolCallCard";
import { PinnedTaskChecklist } from "./tools/tasks";
import { resolveWindow, setLastShown, windowRevision } from "./transcript-window";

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
			if (item.origin?.kind === "hook") {
				return <HookOutput key={item.id} notice={item.origin} item={item} />;
			}
			if (item.origin?.kind === "session") {
				return <SessionMessageRow key={item.id} sender={item.origin} item={item} />;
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
			return item.tone === "loading" ? <SessionLoading key={item.id} item={item} /> : null;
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

function cardsAfter(entry: TranscriptItem | ToolItem[], anchors: Map<string, DesignCardRef[]>): DesignCardRef[] {
	const ids = Array.isArray(entry) ? entry.map((item) => item.id) : [entry.id];
	return ids.flatMap((id) => anchors.get(id) ?? []);
}

function Transcript() {
	const sessionKey = sessionStore.activeSessionKey.value || S.activeSessionKey;
	const awaitsUser = questionsForSession(sessionKey).length > 0 || approvalsForSession(sessionKey).length > 0;
	const items = shownItems(transcriptItems.value, awaitsUser);
	// Subscribe to window moves (scroll, jumps); then render only the window's rows.
	void windowRevision.value;
	setLastShown(items);
	const win = resolveWindow(items);
	const windowed = win.start === 0 && win.end === items.length ? items : items.slice(win.start, win.end);
	const thinking = getItem(THINKING_ITEM_ID, "thinking");
	const lastIndex = lastSettledIndex(items);
	const entries = sessionArtifacts.value;
	const anchors = designCardAnchors(items, entries, sessionKey);
	const modelAnchors = modelCardAnchors(items);
	const nextStep = currentWrapUp(items);
	const isEmpty = isThreadEmpty(items);
	useLayoutEffect(() => {
		S.chatMsgBox?.classList.toggle(THREAD_EMPTY_CLASS, isEmpty);
		followNewContent(transcriptItems.value);
	}, [transcriptItems.value, isEmpty]);
	return (
		<>
			<ChapterToc />
			<OlderMessagesFailure sessionKey={sessionKey} />
			{groupToolRuns(windowed).map((entry) => {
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
			<RunStatus thinking={thinking?.tone === "loading" ? undefined : thinking} />
			{nextStep && <NextStepBox key={`next-${nextStep.id}`} item={nextStep} sessionKey={sessionKey} current />}
			<PinnedTaskChecklist />
		</>
	);
}

let mountedRoot: HTMLElement | null = null;
let stopFollowing: (() => void) | null = null;

/** Render the transcript into a dedicated root inside the scroll container. */
export function mountTranscript(scrollContainer: HTMLElement): HTMLElement {
	const root = document.createElement("div");
	root.id = "transcriptRoot";
	scrollContainer.prepend(root);
	const stopItems = effect(() => {
		void transcriptItems.value;
		noteEndBeforeRender();
	});
	render(<Transcript />, root);
	const stopSize = followThreadSize(scrollContainer, root);
	stopFollowing = () => {
		stopItems();
		stopSize();
	};
	mountedRoot = root;
	return root;
}

export function unmountTranscript(): void {
	stopFollowing?.();
	stopFollowing = null;
	if (!mountedRoot) return;
	render(null, mountedRoot);
	mountedRoot.remove();
	mountedRoot = null;
}
