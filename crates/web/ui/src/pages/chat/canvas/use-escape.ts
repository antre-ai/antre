import { useLayoutEffect, useRef } from "preact/hooks";
import { hasOpenLayer } from "../../../components/ui/layers";
import { typedText } from "./focus";

/** Says whether it used the key. */
type Taker = (event: KeyboardEvent) => boolean;

const takers: { current: Taker }[] = [];

/** A field outside the pane with a text in it: Escape is first for its own menu, and the chat leaves it alone there. */
function isTypedElsewhere({ target }: KeyboardEvent): boolean {
	return !!typedText(target)?.trim() && !(target as Element).closest(".canvas-pane");
}

function offer(event: KeyboardEvent): void {
	if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || hasOpenLayer()) return;
	if (!takers.some(({ current: take }) => take(event))) return;
	event.preventDefault();
	event.stopPropagation();
}

function onKeyDownFirst(event: KeyboardEvent): void {
	if (!isTypedElsewhere(event)) offer(event);
}

/** After the field, and before the chat, which listens on the document. */
function onKeyDownLast(event: KeyboardEvent): void {
	if (isTypedElsewhere(event)) offer(event);
}

/** Gives Escape to the pane before the chat, where it denies what the agent asks, or stops it. The last part drawn comes first. */
export function useEscape(take: Taker): void {
	const taker = useRef(take);
	taker.current = take;
	useLayoutEffect(() => {
		if (takers.length === 0) {
			window.addEventListener("keydown", onKeyDownFirst, true);
			document.body.addEventListener("keydown", onKeyDownLast);
		}
		takers.unshift(taker);
		return () => {
			takers.splice(takers.indexOf(taker), 1);
			if (takers.length > 0) return;
			window.removeEventListener("keydown", onKeyDownFirst, true);
			document.body.removeEventListener("keydown", onKeyDownLast);
		};
	}, []);
}
