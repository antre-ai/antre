// ── Crons page English strings ───────────────────────────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		cronJobs: "Cron jobs",
		heartbeat: "Heartbeat",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		title: "Heartbeat",
		enable: "Enable",
		runNow: "Run now",
		running: "Running\u2026",
		description: "Periodic AI check-in that monitors your environment and reports status.",
		inactiveLabel: "Heartbeat inactive:",
		blockedDisabled: "Heartbeat is disabled. Enable it to allow manual runs.",
		blockedNoPrompt:
			"Heartbeat is inactive because no prompt is configured. Add a custom prompt or write actionable content in HEARTBEAT.md.",
		blockedNoJob: "Heartbeat has no active cron job yet. Save the heartbeat settings to recreate it.",
		lastLabel: "Last:",
		nextLabel: "Next:",
		// Schedule
		scheduleTitle: "Schedule",
		intervalLabel: "Interval",
		modelLabel: "Model",
		modelDefaultPlaceholder: "(default: {{model}})",
		modelServerDefault: "(server default)",
		// Prompt
		promptTitle: "Prompt",
		customPromptLabel: "Custom prompt (optional)",
		customPromptPlaceholder: "Leave blank to use default heartbeat prompt",
		customPromptHint:
			"Leave this empty to use HEARTBEAT.md in your workspace root. If that file exists but is empty/comments-only, heartbeat LLM runs are skipped to save tokens.",
		promptSourceLabel: "Effective prompt source:",
		promptSourceConfig: "config custom prompt",
		promptSourceMd: "HEARTBEAT.md",
		promptSourceDefault: "none (heartbeat inactive)",
		maxResponseCharsLabel: "Max response characters",
		// Active Hours
		activeHoursTitle: "Active hours",
		activeHoursDescription: "Only run heartbeat during these hours.",
		startLabel: "Start",
		endLabel: "End",
		timezoneLabel: "Timezone",
		timezoneLocal: "Local ({{tz}})",
		// Sandbox
		sandboxTitle: "Sandbox",
		sandboxDescription: "Run heartbeat commands in an isolated container.",
		enableSandbox: "Enable sandbox",
		sandboxImageLabel: "Sandbox image",
		sandboxImagePlaceholder: "Default image",
		sandboxSearchPlaceholder: "Search images\u2026",
		// Recent Runs
		recentRunsTitle: "Recent runs",
		noRunsYet: "No runs yet.",
		// Token display
		tokenIn: "{{count}} in",
		tokenOut: "{{count}} out",
		deliveryHint: "Send heartbeat replies to a channel/chat destination.",
		deliverToChannel: "Deliver to channel",
		deliveryRequired:
			"Required when delivery is enabled. Account is your configured channel account id, chat ID is the destination recipient/group id.",
		customPromptHintRich:
			"Leave this empty to use <code>HEARTBEAT.md</code> in your workspace root. If that file exists but is empty/comments-only, heartbeat LLM runs are skipped to save tokens.",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "Cron jobs",
		addJob: "+ Add job",
		noCronJobs: "No cron jobs configured.",
		// Status bar
		statusRunning: "Running",
		statusStopped: "Stopped",
		jobCount: "{{count}} job",
		jobCountPlural: "{{count}} jobs",
		enabledCount: "{{count}} enabled",
		nextRun: "next: {{time}}",
		// Table headers
		headerName: "Name",
		headerSchedule: "Schedule",
		headerNextRun: "Next run",
		headerLastStatus: "Last status",
		headerActions: "Actions",
		headerEnabled: "Enabled",
		// Actions
		edit: "Edit",
		run: "Run",
		history: "History",
		// Schedule formatting
		scheduleAt: "At {{time}}",
		scheduleEveryHours: "Every {{count}}h",
		scheduleEveryMinutes: "Every {{count}}m",
		scheduleEverySeconds: "Every {{count}}s",
		// Run history panel
		runHistoryTitle: "Run history: {{name}}",
		noRunsYet: "No runs yet.",
		// Delete confirmation
		deleteConfirm: "Delete job '{{name}}'?",
		delivery: "Delivery",
		channelAccount: "Channel account",
		chatId: "Chat ID",
		execution: "Execution",
		close: "× Close",
		durationMs: "{{ms}} ms",
		runOnce: "Run once",
		agentTurnHint:
			"Starts an isolated agent turn with this prompt. Enable channel delivery below to send the result to a chat.",
		systemEventHint: "Adds this text to the main session as a system event when the job runs.",
		promptPlaceholder: "Prompt sent to the agent",
		messagePlaceholder: "Message sent to the main session",
		modelAgentTurn: "Model (agent turn)",
		modelAgentTurnHint: "Only used for agent turn jobs.",
		deliverOutput: "Deliver output to channel",
		selectAccount: "Select channel account",
		chatIdRecipient: "Chat ID (recipient)",
		executionTarget: "Execution target",
		host: "Host",
		sandboxOnly: "Used only when the execution target is Sandbox.",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		addJobTitle: "Add job",
		editJobTitle: "Edit job",
		nameLabel: "Name",
		namePlaceholder: "Job name",
		scheduleTypeLabel: "Schedule type",
		scheduleAtOption: "At (one-shot)",
		scheduleEveryOption: "Every (interval)",
		scheduleCronOption: "Cron (expression)",
		everyPlaceholder: "Interval in seconds",
		cronPlaceholder: "*/5 * * * *",
		timezonePlaceholder: "Timezone (optional, e.g. Europe/Paris)",
		payloadTypeLabel: "Payload type",
		systemEventOption: "System event",
		agentTurnOption: "Agent turn",
		messageLabel: "Message",
		messagePlaceholder: "Message text",
		sessionTargetLabel: "Session target",
		targetIsolated: "Isolated",
		targetMain: "Main",
		deleteAfterRun: "Delete after run",
		create: "Create",
	},
	search: {
		channels: "Search channels…",
	},
	status: {
		hbDisabled: "Heartbeat is disabled. Enable it to allow manual runs.",
		hbNoPrompt:
			"Heartbeat is inactive because no prompt is configured. Add a custom prompt or write actionable content in HEARTBEAT.md.",
		hbNoJob: "Heartbeat has no active cron job yet. Save the heartbeat settings to recreate it.",
		at: "At {{date}}",
		everyH: "Every {{value}}h",
		everyM: "Every {{value}}m",
		everyS: "Every {{value}}s",
		tzHelp: "Leave blank to use UTC. Enter {{tz}} to use your local timezone.",
		tzHelpGeneric: "Leave blank to use UTC. Enter a timezone like Europe/Paris to use your local timezone.",
		running: "Running",
		stopped: "Stopped",
		jobs_one: "{{count}} job",
		jobs_other: "{{count}} jobs",
		enabled_one: "{{count}} enabled",
		enabled_other: "{{count}} enabled",
		next: "next: {{date}}",
		deleteConfirm: "Delete job '{{name}}'?",
	},
};
