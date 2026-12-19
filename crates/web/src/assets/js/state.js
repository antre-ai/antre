// E2E test compatibility shim.
//
// With Vite bundling, individual modules are no longer served. The real
// state module lives inside the bundle but is exposed on
// window.__antre_state from app.tsx / onboarding-app.tsx.
//
// This shim re-exports everything the e2e tests need. All mutable
// values use `export let` with a requestAnimationFrame sync loop so
// reads always return the current value from the bundled state.

function state() {
	return window.__antre_state || {};
}

// Default export — proxy to the bundled state namespace, even if imported early.
export default new Proxy({}, {
	get(_target, prop) {
		return state()[prop];
	},
});

// ── Live-synced state (export let + rAF) ────────────────────
// ES module `export let` creates live bindings that update when
// reassigned. We sync all mutable state on each animation frame.
export let connected = state().connected;
export let ws = state().ws;
export let pending = state().pending;
export let activeSessionKey = state().activeSessionKey;
export let sessions = state().sessions;
export let models = state().models;
export let chatSeq = state().chatSeq;
export let chatInput = state().chatInput;
export let streamText = state().streamText;
export let selectedModelId = state().selectedModelId;

// Sync all mutable state from the bundled namespace on each frame.
function _sync() {
	const S = state();
	connected = S.connected;
	ws = S.ws;
	pending = S.pending;
	activeSessionKey = S.activeSessionKey;
	sessions = S.sessions;
	models = S.models;
	chatSeq = S.chatSeq;
	chatInput = S.chatInput;
	streamText = S.streamText;
	selectedModelId = S.selectedModelId;
	requestAnimationFrame(_sync);
}
requestAnimationFrame(_sync);

// ── Setters (proxy to real state module) ────────────────────
export function setConnected(v) { state().setConnected?.(v); connected = v; }
export function setWs(v) { state().setWs?.(v); ws = v; }
export function setChatSeq(v) { state().setChatSeq?.(v); chatSeq = v; }
export function setSessionTokens(v) { state().setSessionTokens?.(v); }
export function setSessionCurrentInputTokens(v) { state().setSessionCurrentInputTokens?.(v); }
export function setSessionCurrentContextTokens(v) { state().setSessionCurrentContextTokens?.(v); }
export function setSessionContextWindow(v) { state().setSessionContextWindow?.(v); }
export function setSessionToolsEnabled(v) { state().setSessionToolsEnabled?.(v); }
export function setSessionExecMode(v) { state().setSessionExecMode?.(v); }
export function setSessionExecPromptSymbol(v) { state().setSessionExecPromptSymbol?.(v); }
export function setCommandModeEnabled(v) { state().setCommandModeEnabled?.(v); }
export function setCachedChannels(v) { state().setCachedChannels?.(v); }
export function setSessionSwitchInProgress(v) { state().setSessionSwitchInProgress?.(v); }
export function setAutoScrollMode(v) { state().setAutoScrollMode?.(v); }

// DOM shorthand
export function $(id) { return state().$?.(id) ?? document.getElementById(id); }
