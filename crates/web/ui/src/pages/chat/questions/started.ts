import { useLayoutEffect } from "preact/hooks";

/** The questions whose answer is being written: only a click on Cancel drops it. */
const started = new Set<string>();

export function useStartedAnswer(id: string, isStarted: boolean): void {
	useLayoutEffect(() => {
		if (!isStarted) return;
		started.add(id);
		return () => {
			started.delete(id);
		};
	}, [id, isStarted]);
}

export function isAnswerStarted(id: string): boolean {
	return started.has(id);
}
