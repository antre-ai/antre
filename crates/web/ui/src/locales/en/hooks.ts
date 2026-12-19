// ── Hooks page English strings ───────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "Hooks",
	reloading: "Reloading\u2026",
	introDescriptionBody:
		"run shell commands in response to lifecycle events (tool calls, messages, sessions, etc.). They live in",
	introDescriptionSuffix: "directories.",
	introHookMdPrefix: "Each hook is a directory containing a",
	introHookMdMiddle:
		"file with TOML frontmatter (events, command, requirements) and optional documentation. Edit the content below and click",
	introHookMdSuffix: "to update.",
	flowEvent: "Event",
	flowHookScript: "Hook script",
	flowResult: "Continue / Modify / Block",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "Loading hooks\u2026",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "Ineligible",
	statusBroken: "Broken",
	statusActive: "Active",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "Project",
	sourceUser: "User",
	sourceBuiltin: "Built-in",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "Events",
	commandLabel: "Command",
	priorityLabel: "Priority",
	timeoutLabel: "Timeout",
	pathLabel: "Path",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} call",
	callCount_other: "{{count}} calls",
	failedCount: "{{count}} failed",
	avgLatency: "{{value}} avg",

	// ── Missing requirements ────────────────────────────────
	missingOs: "OS not supported",
	missingBins: "Missing: {{bins}}",
	missingEnv: "Env: {{vars}}",
	missingFiles: "Script not found: {{files}}",
	brokenReason: "Stopped: {{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "Preview",
	tabSource: "Source",
	noDocumentation: "This hook has no documentation.",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "View source on GitHub",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: 'Hook "{{name}}" enabled',
	hookDisabled: 'Hook "{{name}}" disabled',
	failedAction: "Failed: {{error}}",
	savedHook: 'Saved "{{name}}"',
	failedToSave: "Failed to save: {{error}}",
	hooksReloaded: "Hooks reloaded",
	reloadFailed: "Reload failed: {{error}}",
	unknownError: "unknown error",
	emptyTitle: "No hooks yet",
	emptyState:
		"Create a <code>HOOK.md</code> file in <code>.antre/hooks/my-hook/</code> or <code>~/.antre/hooks/my-hook/</code> to get started.",
};
