// ── What another session's agent sent ───────────────────────
//
// `sessions_send` stores the message as a user-role entry with a `session`
// origin; the thread shows one folded line naming the sender instead of a
// message from the user.

import { Disclosure } from "../../../components/ui/Disclosure";
import { Icon } from "../../../components/ui/Icon";
import { Prose } from "../../../components/ui/Prose";
import { useTranslation } from "../../../i18n";
import { navigate } from "../../../router";
import { sessionPath } from "../../../session-path";
import { sessionStore } from "../../../stores/session-store";
import { Markdown } from "./Markdown";
import type { UserItem } from "./model";

/** Mirrors `SessionSender` of the server. */
export interface SessionSender {
	kind: "session";
	sessionKey: string;
}

interface SessionMessageRowProps {
	sender: SessionSender;
	item: UserItem;
}

function SenderLink({ sessionKey }: { sessionKey: string }) {
	const code = <code className="text-xs break-all">{sessionKey}</code>;
	if (!sessionStore.getByKey(sessionKey)) return <div className="text-ink-muted">{code}</div>;
	const path = sessionPath(sessionKey);
	return (
		<a
			href={path}
			className="text-lake hover:text-lake-hover underline"
			onClick={(event) => {
				event.preventDefault();
				navigate(path);
			}}
		>
			{code}
		</a>
	);
}

export function SessionMessageRow({ sender, item }: SessionMessageRowProps) {
	const { t } = useTranslation("chat");
	const name = sessionStore.getByKey(sender.sessionKey)?.label || sender.sessionKey;
	return (
		<Disclosure
			label={
				<span className="inline-flex items-center gap-2">
					<Icon name="send" size="sm" />
					{t("context.messageFromSession", { session: name })}
				</span>
			}
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-testid="session-message"
		>
			<SenderLink sessionKey={sender.sessionKey} />
			<Prose size="sm">
				<Markdown text={item.text} />
			</Prose>
		</Disclosure>
	);
}
