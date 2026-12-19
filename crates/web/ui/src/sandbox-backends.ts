// ── Names and advice of the sandbox backends ─────────────────

import { idKey, serverText } from "./server-text";

interface BackendText {
	id: string;
	label?: string;
	installHint?: string;
}

export function backendName(backend: BackendText): string {
	return serverText(`images:backends.${idKey(backend.id)}.name`, backend.label || backend.id);
}

/** How to get a backend that is not installed, with `<code>` around commands. */
export function backendInstallHint(backend: BackendText): string {
	return backend.installHint ? serverText(`images:backends.${idKey(backend.id)}.installHint`, backend.installHint) : "";
}
