// ── Sign-out availability ───────────────────────────────────

import { signal } from "@preact/signals";

/** True when auth is on and a credential exists, so signing out means something. */
export const canSignOut = signal<boolean>(false);

export function signOut(): void {
	fetch("/api/auth/logout", { method: "POST" }).finally(() => {
		location.href = "/";
	});
}
