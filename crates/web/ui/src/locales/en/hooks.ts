// ── Hooks page English strings ───────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "Hooks",
	reload: "Reload the hooks",
	reloading: "Reloading\u2026",
	intro:
		"<strong>Hooks</strong> run shell commands when something happens: a tool call, a message, the start of a session. They live in <code>.antre/hooks/</code> folders.",
	howItWorks: "How it works",
	howItWorksText:
		"Each hook is a folder with a <code>HOOK.md</code> file: a TOML header (events, command, requirements) and, if you like, its documentation. To change this file here, open the hook and its <strong>Source</strong> tab.",
	flowEvent: "Event",
	flowHookScript: "Hook script",
	flowResult: "Continue, modify or block",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "Loading the hooks…",
	listFailed: "Could not read the list of hooks",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "Missing requirements",
	statusBroken: "Broken",
	statusNeedsApproval: "Needs approval",
	needsApprovalNew: "This hook is new. It stays off until you approve it: read its command and its files first.",
	needsApprovalChanged:
		"The files of this hook changed since you approved them. It stays off until you approve it again: read its command and its files first.",
	needsApprovalUnreadable:
		"Antre cannot read all the files of this hook, so it does not run it. Check their permissions, then approve it.",
	approve: "Approve and enable",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "Project",
	sourceUser: "User",
	sourceBuiltin: "Built-in",
	sourceBundled: "Comes with Antre",
	sourceConfig: "From antre.toml",
	sourceMod: "From a mod",
	sourcePlugin: "From a plugin",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "Events",
	commandLabel: "Command",
	priorityLabel: "Priority",
	timeoutLabel: "Timeout",
	pathLabel: "Path",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} call",
	callCount_other: "{{count}} calls",
	failedCount_one: "{{count}} failure",
	failedCount_other: "{{count}} failures",
	avgLatency: "{{value}} on average",

	// ── Missing requirements ────────────────────────────────
	missingOs: "Does not run on this operating system",
	missingBins: "Program not found: {{bins}}",
	missingEnv: "Environment variable not set: {{vars}}",
	missingFiles: "Script not found: {{files}}",
	brokenReason: "Stopped: {{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "Preview",
	tabSource: "Source",
	notSaved: "Change not saved",
	noDocumentation: "This hook has no documentation.",
	configHook: "This hook is declared in <code>antre.toml</code>: change it there, then reload the hooks.",
	modHook: "A mod brings this hook: see <link>Settings › Mods</link>.",
	pluginHook: "A Claude Code plugin brings this hook: see <link>Settings › Mods</link>.",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "View the source on GitHub",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: "Hook “{{name}}” enabled",
	hookDisabled: "Hook “{{name}}” disabled",
	failedAction: "Could not change “{{name}}”: {{error}}",
	savedHook: "“{{name}}” saved",
	failedToSave: "Could not save “{{name}}”: {{error}}",
	hooksReloaded: "Hooks reloaded",
	reloadFailed: "Could not reload the hooks: {{error}}",
	emptyTitle: "No hooks yet",
	emptyState:
		"Create a <code>HOOK.md</code> file in <code>.antre/hooks/my-hook/</code> or <code>~/.antre/hooks/my-hook/</code> to get started.",
};
