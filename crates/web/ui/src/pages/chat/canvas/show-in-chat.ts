import { showInThread } from "../transcript/thread-scroll";
import type { TranscriptArtifact } from "./artifacts";
import { coversChat, uncoverChat } from "./store";

/** Long enough to find the message after the scroll. */
const FOUND_MS = 2000;

let found: { node: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;

function unframe(): void {
	if (!found) return;
	clearTimeout(found.timer);
	found.node.classList.remove("canvas-found");
	found = null;
}

/** Several calls in a row are folded into one line, which hides the card of each. */
function unfold(node: HTMLElement): void {
	const folded = node.closest("[hidden]");
	folded?.parentElement?.querySelector<HTMLElement>(":scope > button[aria-expanded='false']")?.click();
}

function bringToView(node: HTMLElement, takeFocus: boolean): void {
	unframe();
	node.classList.add("canvas-found");
	found = { node, timer: setTimeout(unframe, FOUND_MS) };
	showInThread(node, "center");
	if (!takeFocus) return;
	node.tabIndex = -1;
	node.focus({ preventScroll: true });
}

/** Scrolls the chat to what the agent made and frames it for a moment: the card of a snippet, or the card of a tool. */
export function showInChat({ itemId, subject }: TranscriptArtifact): void {
	const item =
		document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`) ?? document.getElementById(itemId);
	const node =
		item?.querySelector<HTMLElement>(`[data-artifact-block="${CSS.escape(subject.key)}"] > :first-child`) ?? item;
	const covered = coversChat();
	uncoverChat();
	if (!node) return;
	unfold(node);
	// Once the chat is drawn without the pane, and the group open. The button that was pressed may be gone, or behind.
	requestAnimationFrame(() => bringToView(node, covered));
}
