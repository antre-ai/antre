// ── Cards that the app itself puts in the thread ─────────────

import type { ComponentChildren, VNode } from "preact";
import { render } from "preact";
import { smartScrollToBottom } from "../../chat-ui";
import { Card, type CardProps } from "../../components/ui/Card";
import { classNames } from "../../components/ui/class-names";
import * as S from "../../state";
import { appendNode } from "./transcript/actions";

/** The answer of a command, or a fact about the session: no message of anyone. */
export function ThreadCard({ className, ...card }: CardProps): VNode {
	return <Card {...card} className={classNames("thread-card", className)} />;
}

/** Draws a card at the end of the thread. Null when no chat is open. */
export function threadCardHost(card: VNode): HTMLElement | null {
	if (!S.chatMsgBox) return null;
	const host = document.createElement("div");
	host.className = "contents";
	render(card, host);
	appendNode(host);
	smartScrollToBottom();
	return host;
}

export function addThreadCard(card: VNode): void {
	threadCardHost(card);
}

interface FactsProps {
	title: string;
	children: ComponentChildren;
}

/** A part of such a card, or of a dialog about the context. */
export function Facts({ title, children }: FactsProps): VNode {
	return (
		<section className="thread-card__part" aria-label={title}>
			<h4 className="thread-card__title">{title}</h4>
			{children}
		</section>
	);
}

export function Note({ children }: { children: ComponentChildren }): VNode {
	return <p className="m-0 text-xs text-ink-muted">{children}</p>;
}
