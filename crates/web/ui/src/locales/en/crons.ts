// ── Crons page English strings ───────────────────────────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		heartbeat: "Heartbeat",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		runNow: "Run now",
		active: "Enabled",
		running: "Running\u2026",
		runFailed: "Could not run the heartbeat: {{error}}",
		save: "Save the settings",
		saveFailed: "Could not save the heartbeat: {{error}}",
		description:
			"At regular intervals, the agent checks what you asked it to watch, and writes to you only if something needs your attention.",
		inactiveLabel: "The heartbeat does not run",
		lastLabel: "Last:",
		nextLabel: "Next:",
		// Schedule
		scheduleTitle: "Schedule",
		intervalLabel: "Interval",
		intervalHint: "A number and a unit, e.g. 90s, 30m or 2h.",
		intervalWrong: "Enter a number and a unit, e.g. 90s, 30m or 2h.",
		modelLabel: "Model",
		// Prompt
		promptTitle: "Prompt",
		customPromptLabel: "Custom prompt (optional)",
		customPromptPlaceholder: "e.g. Check my inbox and tell me what cannot wait.",
		promptSourceLabel: "Prompt in use: <source>{{source}}</source>",
		promptSourceConfig: "the custom one",
		promptSourceMd: "HEARTBEAT.md",
		maxResponseCharsLabel: "Maximum characters per reply",
		// Active Hours
		activeHoursTitle: "Active hours",
		activeHoursDescription: "The heartbeat only runs during these hours.",
		startLabel: "Start",
		endLabel: "End",
		timezoneLabel: "Time zone",
		timezoneLocal: "Local ({{tz}})",
		// Sandbox
		sandboxTitle: "Sandbox",
		sandboxDescription: "Run the commands of the heartbeat in an isolated container.",
		enableSandbox: "Use the sandbox",
		sandboxImageLabel: "Sandbox image",
		sandboxImagePlaceholder: "Default image",
		sandboxSearchPlaceholder: "Search images\u2026",
		// Recent Runs
		recentRunsTitle: "Recent runs",
		noRunsYet: "No runs yet",
		// Token display
		deliveryHint: "Sends the replies of the heartbeat to a chat.",
		channelHint: "The ID of a channel account, or one from the list.",
		customPromptHintRich:
			"Leave empty to use <code>HEARTBEAT.md</code> at the root of your workspace. With neither, the heartbeat does not run, to save tokens.",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "Cron jobs",
		addJob: "Add a job",
		noCronJobs: "No cron jobs yet",
		noCronJobsHint: "A job sends a prompt to the agent at the times you choose.",
		loadFailed: "Could not load the jobs: {{error}}",
		// Status bar
		statusRunning: "Running",
		// Table headers
		headerName: "Name",
		headerEnabled: "Enabled",
		enabledNamed: "{{name}} enabled",
		// Actions
		edit: "Edit",
		runFailed: "Could not run “{{name}}”: {{error}}",
		updateFailed: "Could not change “{{name}}”: {{error}}",
		deleteFailed: "Could not delete “{{name}}”: {{error}}",
		history: "History",
		// Run history panel
		runHistoryTitle: "Run history: {{name}}",
		// Delete confirmation
		delivery: "Delivery",
		sentTo: "Sent to {{channel}}",
		defaultModel: "Default model",
		channelAccount: "Channel account",
		channelRequired: "Choose a channel account.",
		chatId: "Chat ID",
		chatIdHint: "The person or group that gets the message.",
		chatIdRequired: "Enter the chat ID.",
		runOnce: "Once",
		agentTurnHint:
			"The agent answers the prompt in a session made for the job. Enable “Send the result to a channel” below to get the answer in a chat.",
		systemEventHint: "Adds this message to the main session, as a system event, when the job runs.",
		promptPlaceholder: "Prompt sent to the agent",
		messagePlaceholder: "Message sent to the main session",
		deliverOutput: "Send the result to a channel",
		selectAccount: "Choose a channel account",
		executionTarget: "Where the commands run",
		host: "Host",
		thisMachine: "This machine",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		editJobTitle: "Edit the job",
		namePlaceholder: "e.g. Morning summary",
		nameRequired: "Enter a name.",
		scheduleEveryOption: "At a regular interval",
		atLabel: "Date and time",
		atRequired: "Choose a date and a time.",
		atHint: "In your time zone, {{tz}}.",
		atPast: "Choose a date and a time in the future.",
		everyLabel: "Interval in seconds",
		everyRequired: "Enter a number of seconds, 1 or more.",
		cronLabel: "Cron expression",
		cronRequired: "Enter a cron expression.",
		cronHint: "Minute, hour, day, month, weekday, e.g. <code>0 8 * * MON-FRI</code>",
		cronWrong: "Enter five fields separated by spaces, or a word such as @daily.",
		tzWrong: "This time zone does not exist.",
		payloadTypeLabel: "What the job does",
		systemEventOption: "Adds a message to the main session",
		agentTurnOption: "Asks the agent",
		messageLabel: "Message",
		messageRequired: "Enter the message to send.",
		sessionTargetLabel: "Session",
		targetIsolated: "Session made for the job",
		targetMain: "Main session",
		targetNamed: "Session “{{name}}”",
		deleteAfterRun: "Delete the job after it runs",
		saveFailed: "Could not save the job: {{error}}",
		saveJob: "Save the job",
		addThisJob: "Add the job",
	},
	runs: {
		loadFailed: "Could not load the runs: {{error}}",
		tokensIn: "{{value}} tokens in",
		tokensOut: "{{value}} tokens out",
		status: {
			ok: "Succeeded",
			error: "Failed",
			skipped: "Skipped",
		},
	},
	search: {
		channels: "Search channels…",
	},
	status: {
		hbDisabled: "It is disabled. Enable it to run it, on schedule or by hand.",
		hbNoPrompt: "Add a prompt below, or write instructions in HEARTBEAT.md.",
		hbNoJob: "It has no schedule yet. Save the settings to give it one.",
		at: "At {{date}}",
		everyH: "Every {{value}} h",
		everyM: "Every {{value}} min",
		everyS: "Every {{value}} s",
		tzHelp: "Leave empty to use UTC. Enter {{tz}} to use your own time zone.",
		tzHelpGeneric: "Leave empty to use UTC. Enter a time zone like Europe/Paris to use your own.",
		running: "Running",
		stopped: "Stopped",
		jobs_one: "{{count}} job",
		jobs_other: "{{count}} jobs",
		enabled_one: "{{count}} enabled",
		enabled_other: "{{count}} enabled",
		next: "next: {{date}}",
		deleteConfirm: "Delete the job “{{name}}”?",
		deleteConfirmText: "It will no longer run, and its run history will be lost.",
		deleteJob: "Delete the job",
	},
};
