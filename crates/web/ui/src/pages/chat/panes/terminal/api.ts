import { type ApiRefusal, answerReason, fetchAnswer } from "../../../../refusal";
// ── Session terminal REST calls ─────────────────────────────

export interface TerminalTab {
	id: string;
	/** The name the agent knows it by. */
	title: string;
	/** Where its shell was started: the session may have another project since. */
	cwd: string | null;
	/** Whether the shell runs in the session's container. */
	sandbox: boolean;
}

export interface TabsResponse {
	tabs: TerminalTab[];
	/** Where the next shell starts. */
	cwd: string | null;
	canWrite: boolean;
}

export class TerminalApiError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message);
	}
}

async function call<T>(method: string, sessionKey: string, tab?: string): Promise<T> {
	const query = new URLSearchParams({ session: sessionKey });
	if (tab) query.set("tab", tab);
	const response = await fetchAnswer(`/api/terminal/session/tabs?${query.toString()}`, {
		method,
		credentials: "same-origin",
	});
	const body = (await response.json().catch(() => ({}))) as ApiRefusal & T;
	if (!response.ok) {
		throw new TerminalApiError(answerReason(body, `HTTP ${response.status}`), body.code ?? "TERMINAL_ERROR");
	}
	return body;
}

export function listTabs(sessionKey: string): Promise<TabsResponse> {
	return call<TabsResponse>("GET", sessionKey);
}

export async function openTab(sessionKey: string): Promise<TerminalTab> {
	const body = await call<{ tab: TerminalTab }>("POST", sessionKey);
	return body.tab;
}

export function folderOf(tab: TerminalTab): string {
	return tab.cwd?.split("/").pop() ?? "";
}

/**
 * A number for each tab. The server names a tab after its folder, which the line of the path already says, and
 * counts them in that name ("app", "app 2"): its count is kept while it is free, so that a name outlives a reload.
 */
export function numberTabs(tabs: TerminalTab[]): Map<string, number> {
	const numbers = new Map<string, number>();
	const taken = new Set<number>();
	for (const tab of tabs) {
		const folder = folderOf(tab);
		const count = tab.title.startsWith(folder) ? tab.title.slice(folder.length) : tab.title;
		let number = Number(/ (\d+)$/.exec(count)?.[1] ?? 1);
		if (taken.has(number) || number < 1) {
			number = 1;
			while (taken.has(number)) number += 1;
		}
		taken.add(number);
		numbers.set(tab.id, number);
	}
	return numbers;
}

export async function closeTab(sessionKey: string, tab: string): Promise<void> {
	await call<{ closed: boolean }>("DELETE", sessionKey, tab);
}
