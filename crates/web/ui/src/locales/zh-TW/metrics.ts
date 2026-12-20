// ── Metrics page Traditional Chinese (Taiwan) strings ───────

export default {
	// ── Page chrome ────────────────────────────────────────
	title: "監控",
	tabs: {
		overview: "總覽",
		charts: "圖表",
	},

	// ── Live indicator ─────────────────────────────────────
	live: "即時",

	// ── Loading & error states ─────────────────────────────
	loadingMetrics: "正在載入指標…",
	loadFailed: "無法載入指標",
	historyFailed: "無法載入圖表資料",
	metricsDisabled: "指標未啟用",
	metricsDisabledHint: "若要啟用，請在 antre.toml 中加入以下內容，然後重新啟動 Antre。",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "尚無活動",
	noActivityDescription: "開始使用 Antre 後，指標會顯示在這裡。在工作階段中傳送一則訊息即可看到最初的指標。",
	collectingTitle: "正在收集資料\u2026",
	collectingDescription: "完成最初的幾次測量後，圖表會顯示出來，大約需要 20 到 30 秒。",

	// ── Time range selector ────────────────────────────────
	timeRange: {
		fiveMin: "5 分鐘",
		oneHour: "1 小時",
		twentyFourHours: "24 小時",
		sevenDays: "7 天",
		thirtyDays: "30 天",
		ninetyDays: "90 天",
		label: "時間範圍",
	},

	// ── Section headings ───────────────────────────────────
	sections: {
		system: "系統",
		llmUsage: "模型",
		toolsMcp: "工具與 MCP",
		byProvider: "依供應商",
		prometheus: "Prometheus 端點",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "已執行",
		connectedClients: "開啟的連線",
		activeSessions: "使用中的工作階段",
		httpRequests: "HTTP 請求",
		processMemory: "Antre 使用的記憶體",
		completions: "模型呼叫",
		inputTokens: "輸入 token",
		outputTokens: "輸出 token",
		cacheTokens: "快取 token",
		toolExecutions: "工具呼叫",
		toolsActive: "執行中的工具",
		mcpToolCalls: "MCP 工具呼叫",
		mcpServers: "MCP 伺服器",
	},

	// ── Metric card subtitles (interpolated) ───────────────
	errorsCount_one: "{{count}} 個錯誤",
	errorsCount_other: "{{count}} 個錯誤",
	cacheRead: "讀取：{{value}}",

	// ── Chart titles ───────────────────────────────────────
	charts: {
		tokenUsageTotal: "token 用量（總計）",
		inputTokensByProvider: "各供應商的輸入 token",
		outputTokensByProvider: "各供應商的輸出 token",
		requests: "請求",
		connections: "連線",
		memoryUsage: "記憶體用量（MB）",
		toolActivity: "工具活動",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "時間",
		inputTokens: "輸入 token",
		outputTokens: "輸出 token",
		httpRequests: "HTTP 請求",
		llmCompletions: "模型呼叫",
		wsActive: "開啟的連線",
		activeSessions: "使用中的工作階段",
		processMemory: "Antre 使用的記憶體",
		localLlamaCpp: "llama.cpp 使用的記憶體",
		toolExecutions: "工具呼叫",
		mcpCalls: "MCP 工具呼叫",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "供應商",
		completions: "模型呼叫",
		inputTokens: "輸入 token",
		outputTokens: "輸出 token",
		errors: "錯誤",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription: "Prometheus 從此網址讀取指標，然後可以在 Grafana 中顯示。",
	insights: {
		loading: "正在載入統計…",
		empty: "尚無用量",
		emptyHint: "Antre 執行期間會產生統計。",
		loadFailed: "無法載入統計",
		totalTokens: "token 總數",
		completionsPerHour: "每小時模型呼叫",
		llmErrors: "模型錯誤",
		toolErrors: "工具錯誤",
		byProvider: "各供應商的用量",
		total: "總計",
		basedOn: "測量次數：{{points}}，時長 {{hours}} 小時。",
		tab: "統計",
	},
};
