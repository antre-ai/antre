import type { ComponentChildren, RefObject, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Notice } from "../components/ui/Notice";

/**
 * Brings a message into view each time it changes: a form can be sent from a field, or from a card, that is
 * far from where its answer is drawn. The ref goes to the box around the message.
 */
export function useInView<Box extends HTMLElement>(message: string): RefObject<Box | null> {
	const box = useRef<Box>(null);
	useLayoutEffect(() => {
		if (message) box.current?.scrollIntoView({ block: "nearest" });
	}, [message]);
	return box;
}

interface RefusalNoticeProps {
	/** What it was about, when the place does not say it. */
	title?: ComponentChildren;
	/** Nothing is drawn without one. */
	reason: string;
}

/** Why a step of the setup window was refused. */
export function RefusalNotice({ title, reason }: RefusalNoticeProps): VNode | null {
	const box = useInView<HTMLDivElement>(reason);
	if (!reason) return null;
	return (
		<div ref={box} className="scroll-m-4">
			<Notice tone="error" title={title}>
				<span className="whitespace-pre-line">{reason}</span>
			</Notice>
		</div>
	);
}
