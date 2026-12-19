// ── Preact signal bridge for shared state ─────────────────────
// Mirrors key state.ts vars as Preact signals so that both imperative
// code (websocket.ts) and Preact pages can coexist during migration.

import type { Signal } from "@preact/signals";
import { signal } from "@preact/signals";

export const connected: Signal<boolean> = signal(false);
export const sandboxInfo: Signal<unknown | null> = signal(null);
