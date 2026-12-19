// Where a session is. The first setup reads it too, and has no router.

export function sessionPath(key: string): string {
	return `/chats/${key.replace(/:/g, "/")}`;
}

/** The session that was open last. */
export function lastSessionPath(): string {
	return sessionPath(localStorage.getItem("antre-session") || "main");
}
