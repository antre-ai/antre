// ── Metrics page Chinese (Simplified) strings ───────────────

export default {
	// ── Page chrome ────────────────────────────────────────
	title: "监控",
	tabs: {
		overview: "概览",
		charts: "图表",
	},

	// ── Live indicator ─────────────────────────────────────
	live: "实时",

	// ── Loading & error states ─────────────────────────────
	loadingMetrics: "正在加载指标…",
	loadFailed: "无法加载指标",
	historyFailed: "无法加载图表数据",
	metricsDisabled: "指标未启用",
	metricsDisabledHint: "要启用指标，请在 antre.toml 中加入以下内容，然后重启 Antre。",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "暂无活动",
	noActivityDescription: "开始使用 Antre 后，指标会显示在这里。在会话中发送一条消息即可看到最初的指标。",
	collectingTitle: "正在收集数据…",
	collectingDescription: "完成最初的几次测量后，图表会显示出来，大约需要 20 到 30 秒。",

	// ── Time range selector ────────────────────────────────
	timeRange: {
		fiveMin: "5 分钟",
		oneHour: "1 小时",
		twentyFourHours: "24 小时",
		sevenDays: "7 天",
		thirtyDays: "30 天",
		ninetyDays: "90 天",
		label: "时间范围",
	},

	// ── Section headings ───────────────────────────────────
	sections: {
		system: "系统",
		llmUsage: "模型",
		toolsMcp: "工具与 MCP",
		byProvider: "按提供商",
		prometheus: "Prometheus 端点",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "已运行",
		connectedClients: "打开的连接",
		activeSessions: "使用中的会话",
		httpRequests: "HTTP 请求",
		processMemory: "Antre 使用的内存",
		completions: "模型调用",
		inputTokens: "输入 token",
		outputTokens: "输出 token",
		cacheTokens: "缓存 token",
		toolExecutions: "工具调用",
		toolsActive: "运行中的工具",
		mcpToolCalls: "MCP 工具调用",
		mcpServers: "MCP 服务器",
	},

	// ── Metric card subtitles (interpolated) ───────────────
	errorsCount_one: "{{count}} 个错误",
	errorsCount_other: "{{count}} 个错误",
	cacheRead: "读取：{{value}}",

	// ── Chart titles ───────────────────────────────────────
	charts: {
		tokenUsageTotal: "token 用量（总计）",
		inputTokensByProvider: "各提供商的输入 token",
		outputTokensByProvider: "各提供商的输出 token",
		requests: "请求",
		connections: "连接",
		memoryUsage: "内存用量（MB）",
		toolActivity: "工具活动",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "时间",
		inputTokens: "输入 token",
		outputTokens: "输出 token",
		httpRequests: "HTTP 请求",
		llmCompletions: "模型调用",
		wsActive: "打开的连接",
		activeSessions: "使用中的会话",
		processMemory: "Antre 使用的内存",
		localLlamaCpp: "llama.cpp 使用的内存",
		toolExecutions: "工具调用",
		mcpCalls: "MCP 工具调用",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "提供商",
		completions: "模型调用",
		inputTokens: "输入 token",
		outputTokens: "输出 token",
		errors: "错误",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription: "Prometheus 从此地址读取指标，然后可以在 Grafana 中显示。",
	insights: {
		loading: "正在加载统计…",
		empty: "暂无用量",
		emptyHint: "Antre 运行期间会生成统计。",
		loadFailed: "无法加载统计",
		totalTokens: "token 总数",
		completionsPerHour: "每小时模型调用",
		llmErrors: "模型错误",
		toolErrors: "工具错误",
		byProvider: "各提供商的用量",
		total: "总计",
		basedOn: "测量次数：{{points}}，时长 {{hours}} 小时。",
		tab: "统计",
	},
};
