// ── Metrics page English strings ─────────────────────────

export default {
	// ── Page chrome ────────────────────────────────────────
	title: "Monitoring",
	tabs: {
		overview: "Overview",
		charts: "Charts",
	},

	// ── Live indicator ─────────────────────────────────────
	live: "Live",

	// ── Loading & error states ─────────────────────────────
	loadingMetrics: "Loading the metrics…",
	loadFailed: "Could not load the metrics",
	historyFailed: "Could not load what the charts show",
	metricsDisabled: "Metrics are not enabled",
	metricsDisabledHint: "To enable them, add this to antre.toml, then restart Antre.",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "No activity yet",
	noActivityDescription:
		"The metrics appear here once you use Antre. Send a message in a session to see the first ones.",
	collectingTitle: "Collecting the data…",
	collectingDescription: "The charts appear after the first measurements, in 20 to 30 seconds.",

	// ── Time range selector ────────────────────────────────
	timeRange: {
		fiveMin: "5 min",
		oneHour: "1 hour",
		twentyFourHours: "24 hours",
		sevenDays: "7 days",
		thirtyDays: "30 days",
		ninetyDays: "90 days",
		label: "Period",
	},

	// ── Section headings ───────────────────────────────────
	sections: {
		system: "System",
		llmUsage: "Models",
		toolsMcp: "Tools and MCP",
		byProvider: "By provider",
		prometheus: "Prometheus endpoint",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "Running for",
		connectedClients: "Open connections",
		activeSessions: "Active sessions",
		httpRequests: "HTTP requests",
		processMemory: "Memory used by Antre",
		completions: "Model calls",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		cacheTokens: "Cached tokens",
		toolExecutions: "Tool calls",
		toolsActive: "Tools running now",
		mcpToolCalls: "MCP tool calls",
		mcpServers: "MCP servers",
	},

	// ── Metric card subtitles (interpolated) ───────────────
	errorsCount_one: "{{count}} error",
	errorsCount_other: "{{count}} errors",
	cacheRead: "read: {{value}}",

	// ── Chart titles ───────────────────────────────────────
	charts: {
		tokenUsageTotal: "Token usage (total)",
		inputTokensByProvider: "Input tokens by provider",
		outputTokensByProvider: "Output tokens by provider",
		requests: "Requests",
		connections: "Connections",
		memoryUsage: "Memory used (MB)",
		toolActivity: "Tool activity",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "Time",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		httpRequests: "HTTP requests",
		llmCompletions: "Model calls",
		wsActive: "Open connections",
		activeSessions: "Active sessions",
		processMemory: "Memory used by Antre",
		localLlamaCpp: "Memory used by llama.cpp",
		toolExecutions: "Tool calls",
		mcpCalls: "MCP tool calls",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "Provider",
		completions: "Model calls",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		errors: "Errors",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription: "Prometheus reads the metrics at this address. Grafana can then draw them.",
	insights: {
		loading: "Loading the statistics…",
		empty: "No usage yet",
		emptyHint: "The statistics are made while Antre runs.",
		loadFailed: "Could not load the statistics",
		totalTokens: "Total tokens",
		completionsPerHour: "Model calls per hour",
		llmErrors: "Model errors",
		toolErrors: "Tool errors",
		byProvider: "Usage by provider",
		total: "Total",
		basedOn: "Measurements: {{points}}, over {{hours}} h.",
		tab: "Statistics",
	},
};
