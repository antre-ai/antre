// ── What the host runs: the windows of its desktop, its emulators ──

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RetryNotice } from "../../../../components/ui/Failures";
import { Loading } from "../../../../components/ui/States";
import { reasonOf } from "../../../../refusal";

const REFRESH_MS = 5_000;

interface HostList<List> {
	list: List | null;
	/** Why it could not be read. */
	failure: string | null;
}

/**
 * The list that `read` gives, asked for again while the pane is visible; `onList` sees each one. Until there is one to
 * show, the second value is what to draw instead.
 */
export function useHostList<List>(
	visible: boolean,
	read: () => Promise<List>,
	onList: (list: List) => void,
): [List, null] | [null, VNode] {
	const [{ list, failure }, setState] = useState<HostList<List>>({ list: null, failure: null });
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		const refresh = () =>
			read()
				.then((answer) => {
					if (cancelled) return;
					setState({ list: answer, failure: null });
					onList(answer);
				})
				.catch((cause: unknown) => {
					if (!cancelled) setState({ list: null, failure: reasonOf(cause) });
				});
		void refresh();
		const timer = window.setInterval(refresh, REFRESH_MS);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [visible, attempt]);

	if (list) return [list, null];
	if (failure === null) return [null, <Loading key="loading" block />];
	return [
		null,
		<RetryNotice key="failure" compact className="side-pane__notice" onRetry={() => setAttempt(attempt + 1)}>
			{failure}
		</RetryNotice>,
	];
}
