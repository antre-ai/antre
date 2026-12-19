// ── What `chat-ui.ts` adds to the thread without the store ──

import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { Prose } from "../../../components/ui/Prose";
import { Loading } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { Markdown } from "./Markdown";
import { ErrorLine } from "./ThreadError";

/** `busy` is the line of a command that waits for its answer. */
export type MessageRole = "user" | "assistant" | "system" | "busy" | "error";

export function newMessagesButton(onClick: () => void): VNode {
	return (
		<div className="new-content-indicator">
			<Button size="sm" icon="chevron-down" onClick={onClick} data-testid="new-messages">
				{t("chat:ui.newMessages")}
			</Button>
		</div>
	);
}

export function messageBody(role: MessageRole, text: string, markdown: boolean): VNode {
	if (role === "error") return <ErrorLine text={text} />;
	if (role === "busy") return <Loading label={text} />;
	if (!markdown) return <>{text}</>;
	const notice = role === "system";
	return (
		<Prose size={notice ? "sm" : undefined} className={notice ? "notice-prose" : "msg-prose"}>
			<Markdown text={text} />
		</Prose>
	);
}
