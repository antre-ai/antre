// ── Provider modal — thin re-export barrel ──────────────────
//
// All implementation lives in ./providers/ sub-modules.

export { initModelLifecycleTracking, showModelDownloadProgress } from "./providers/local-models";
export { openProviderModal, openProviderSetup } from "./providers/shared";
