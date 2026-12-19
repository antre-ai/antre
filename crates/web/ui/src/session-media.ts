/** Address of a file the server keeps with a session. `path` is its path or its name, as the history holds it. */
export function sessionMediaUrl(sessionKey: string, path: string): string {
	const filename = path.split("/").pop() ?? "";
	return `/api/sessions/${encodeURIComponent(sessionKey)}/media/${encodeURIComponent(filename)}`;
}
