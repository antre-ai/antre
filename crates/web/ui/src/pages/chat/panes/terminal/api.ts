// ── Session terminal REST calls ─────────────────────────────

export interface TerminalTab {
	id: string;
	title: string;
}

export interface TabsResponse {
	tabs: TerminalTab[];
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
	const response = await fetch(`/api/terminal/session/tabs?${query.toString()}`, {
		method,
		credentials: "same-origin",
	});
	const body = (await response.json().catch(() => ({}))) as { code?: string; error?: string } & T;
	if (!response.ok) throw new TerminalApiError(body.error ?? response.statusText, body.code ?? "TERMINAL_ERROR");
	return body;
}

export function listTabs(sessionKey: string): Promise<TabsResponse> {
	return call<TabsResponse>("GET", sessionKey);
}

export async function openTab(sessionKey: string): Promise<TerminalTab> {
	const body = await call<{ tab: TerminalTab }>("POST", sessionKey);
	return body.tab;
}

export async function closeTab(sessionKey: string, tab: string): Promise<void> {
	await call<{ closed: boolean }>("DELETE", sessionKey, tab);
}
