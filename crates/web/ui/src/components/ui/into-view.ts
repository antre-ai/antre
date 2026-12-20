import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/**
 * Brings a message into view each time its text changes: a form can be sent from a field, or from a card, that is far
 * from where its answer is drawn. The ref goes to the box of the message.
 */
export function useInView<Box extends HTMLElement>(): RefObject<Box | null> {
	const box = useRef<Box>(null);
	const seen = useRef("");
	useLayoutEffect(() => {
		const text = box.current?.textContent ?? "";
		if (text && text !== seen.current) box.current?.scrollIntoView({ block: "nearest" });
		seen.current = text;
	});
	return box;
}
