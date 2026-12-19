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
	loadingMetrics: "Loading metrics\u2026",
	metricsDisabled: "Metrics are not enabled",
	metricsDisabledHint: "To turn them on, add this to antre.toml, then restart Antre.",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "No activity yet",
	noActivityDescription:
		"Metrics will appear here once you start using Antre. Try sending a message or running a tool to see data.",
	collectingTitle: "Collecting data\u2026",
	collectingDescription:
		"Historical charts will appear here after a few data points are collected. This typically takes about 20\u201330 seconds.",

	// ── Time range selector ────────────────────────────────
	timeRange: {
		fiveMin: "5 min",
		oneHour: "1 hour",
		twentyFourHours: "24 hours",
		sevenDays: "7 days",
		thirtyDays: "30 days",
		ninetyDays: "90 days",
		label: "Time range",
	},

	// ── Section headings ───────────────────────────────────
	sections: {
		system: "System",
		llmUsage: "LLM usage",
		toolsMcp: "Tools & MCP",
		byProvider: "By provider",
		prometheus: "Prometheus endpoint",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "Uptime",
		connectedClients: "Connected clients",
		activeSessions: "Active sessions",
		httpRequests: "HTTP requests",
		processMemory: "Process memory",
		completions: "Completions",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		cacheTokens: "Cache tokens",
		toolExecutions: "Tool executions",
		toolsActive: "Tools active",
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
		memoryUsage: "Memory usage (MiB)",
		toolActivity: "Tool activity",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "Time",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		httpRequests: "HTTP requests",
		llmCompletions: "LLM completions",
		wsActive: "WebSocket active",
		activeSessions: "Active sessions",
		processMemory: "Process memory",
		localLlamaCpp: "Local llama.cpp",
		toolExecutions: "Tool executions",
		mcpCalls: "MCP calls",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "Provider",
		completions: "Completions",
		inputTokens: "Input tokens",
		outputTokens: "Output tokens",
		errors: "Errors",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription: "Scrape this endpoint with Prometheus or import into Grafana for advanced visualization.",
	insights: {
		loading: "Loading insights…",
		empty: "No usage data yet",
		emptyHint: "Metrics are collected while the gateway is running.",
		loadFailed: "Could not load the usage figures",
		totalTokens: "Total tokens",
		completionsPerHour: "Completions/hour",
		llmErrors: "LLM errors",
		toolErrors: "Tool errors",
		byProvider: "Usage by provider",
		total: "Total",
		basedOn: "Based on {{points}} data points over {{hours}} hours.",
		tab: "Insights",
	},
};
