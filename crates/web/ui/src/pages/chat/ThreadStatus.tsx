// ── Work in progress, shown in the thread while it lasts ─────

import type { VNode } from "preact";
import { render } from "preact";
import { Progress } from "../../components/ui/Progress";
import { Loading } from "../../components/ui/States";
import { threadCardHost } from "./thread-card";
import { removeNode } from "./transcript/actions";

interface ThreadProgress {
	/** 0 to 100; left out while the amount is unknown. */
	value?: number;
	detail?: string;
}

export interface ThreadStatus {
	/** Draws a bar under the text. */
	update: (progress: ThreadProgress) => void;
	remove: () => void;
}

/** Says in the thread that something is going on. Null when no chat is open. */
export function addThreadStatus(label: string, progress?: ThreadProgress): ThreadStatus | null {
	const draw = (current: ThreadProgress | undefined): VNode => (
		<div className="thread-card">{current ? <Progress label={label} {...current} /> : <Loading label={label} />}</div>
	);
	const host = threadCardHost(draw(progress));
	if (!host) return null;
	return {
		update: (next) => render(draw(next), host),
		remove: () => {
			render(null, host);
			removeNode(host);
		},
	};
}
