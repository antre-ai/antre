// ── The line under the last message ─────────────────────────

import { useLayoutEffect, useRef } from "preact/hooks";
import { type RetryWait, WorkingStatus } from "../../../components/WorkingStatus";
import { t } from "../../../i18n";
import { showThinkingTail } from "../../../ws/shared";
import { DelegationTray } from "../DelegationTray";
import { QuotaWaitStatus } from "../QuotaWaitStatus";
import { ShellTaskTray } from "../ShellTaskTray";
import type { ThinkingItem } from "./model";

/** What the model is thinking, as it comes: the end of it, when it is long. */
function LiveThoughts({ text }: { text: string }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (ref.current) showThinkingTail(ref.current);
	}, [text]);
	return (
		<div ref={ref} className="thinking-text">
			{text}
		</div>
	);
}

/** What the provider said no to is asked again later. */
function retryOf(thinking: ThinkingItem): RetryWait | undefined {
	return thinking.tone === "retry" ? { reason: thinking.text, at: thinking.retryAt ?? 0 } : undefined;
}

interface RunStatusProps {
	thinking: ThinkingItem | undefined;
}

/** What the agent does now, what it waits for and what runs in the background. */
export function RunStatus({ thinking }: RunStatusProps) {
	return (
		<div className="thread-status">
			{thinking ? (
				<div id={thinking.id} className="contents">
					{thinking.tone !== "retry" && thinking.text.trim() ? <LiveThoughts text={thinking.text} /> : null}
					<WorkingStatus step={t("chat:thinking")} retry={retryOf(thinking)} />
				</div>
			) : (
				<WorkingStatus />
			)}
			<QuotaWaitStatus />
			<ShellTaskTray />
			<DelegationTray />
		</div>
	);
}
