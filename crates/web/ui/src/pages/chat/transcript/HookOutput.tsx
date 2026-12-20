// ── What a hook told the agent ──────────────────────────────
//
// A hook that runs after a compaction can print something for the agent. It is
// stored as a user-role message with a `hook` origin; this line stands for it.

import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Disclosure } from "../../../components/ui/Disclosure";
import { useTranslation } from "../../../i18n";
import type { UserItem } from "./model";

/** Mirrors `HookNotice` of the server. */
export interface HookNotice {
	kind: "hook";
	event: string;
	output: string;
}

interface HookOutputProps {
	notice: HookNotice;
	item: UserItem;
}

export function HookOutput({ notice, item }: HookOutputProps) {
	const { t } = useTranslation("chat");
	const label = t("context.hookOutput", { event: notice.event });
	return (
		<Disclosure label={label} data-item-id={item.id} data-history-index={item.historyIndex} data-testid="hook-output">
			<CodeBlock label={label} text={notice.output} wrap className="max-h-64" />
		</Disclosure>
	);
}
