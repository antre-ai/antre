// ── Crons page Traditional Chinese (Taiwan) strings ─────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		heartbeat: "心跳檢查",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		enable: "啟用",
		runNow: "立即執行",
		running: "執行中\u2026",
		description: "由 AI 定期自動檢查環境並回報狀態。",
		inactiveLabel: "心跳檢查未啟用",
		lastLabel: "上次：",
		nextLabel: "下次：",
		// Schedule
		scheduleTitle: "排程",
		intervalLabel: "間隔",
		modelLabel: "模型",
		// Prompt
		promptTitle: "提示詞",
		customPromptLabel: "自訂提示詞（選填）",
		customPromptPlaceholder: "留空以使用預設心跳檢查提示詞",
		promptSourceLabel: "生效的提示詞來源：",
		promptSourceConfig: "組態自訂提示詞",
		promptSourceMd: "HEARTBEAT.md",
		promptSourceDefault: "無（心跳檢查未啟用）",
		maxResponseCharsLabel: "回應字元數上限",
		// Active Hours
		activeHoursTitle: "有效時段",
		activeHoursDescription: "僅在這些時段內執行心跳檢查。",
		startLabel: "開始",
		endLabel: "結束",
		timezoneLabel: "時區",
		timezoneLocal: "本地（{{tz}}）",
		// Sandbox
		sandboxTitle: "沙盒",
		sandboxDescription: "在隔離的容器中執行心跳檢查指令。",
		enableSandbox: "啟用沙盒",
		sandboxImageLabel: "沙盒映像檔",
		sandboxImagePlaceholder: "預設映像檔",
		sandboxSearchPlaceholder: "搜尋映像檔\u2026",
		// Recent Runs
		recentRunsTitle: "最近的執行紀錄",
		noRunsYet: "尚無執行紀錄。",
		// Token display
		deliveryHint: "將 heartbeat 回覆傳送到頻道/聊天目標。",
		deliverToChannel: "傳遞到頻道",
		deliveryRequired: "啟用傳遞時必填。帳號是你設定的頻道帳號 ID，聊天 ID 是目標接收者/群組 ID。",
		customPromptHintRich:
			"留空則使用工作區根目錄下的 <code>HEARTBEAT.md</code>。如果該檔案存在但為空或只有註解，將略過 heartbeat LLM 執行以節省權杖。",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "排程任務",
		addJob: "新增任務",
		noCronJobs: "尚未設定排程任務。",
		// Status bar
		statusRunning: "執行中",
		// Table headers
		headerName: "名稱",
		headerEnabled: "已啟用",
		// Actions
		edit: "編輯",
		run: "執行",
		history: "歷史紀錄",
		// Run history panel
		runHistoryTitle: "執行歷史紀錄：{{name}}",
		// Delete confirmation
		delivery: "傳遞",
		channelAccount: "頻道帳號",
		chatId: "聊天 ID",
		runOnce: "執行一次",
		agentTurnHint: "使用此提示啟動一次獨立的代理輪次。在下方啟用頻道傳遞即可將結果傳送到聊天。",
		systemEventHint: "任務執行時，將此文字作為系統事件加入主工作階段。",
		promptPlaceholder: "傳送給代理的提示",
		messagePlaceholder: "傳送到主工作階段的訊息",
		modelAgentTurn: "模型（代理輪次）",
		modelAgentTurnHint: "僅用於代理輪次任務。",
		deliverOutput: "將輸出傳遞到頻道",
		selectAccount: "選擇頻道帳號",
		chatIdRecipient: "聊天 ID（接收者）",
		executionTarget: "執行目標",
		host: "主機",
		sandboxOnly: "僅當執行目標為沙箱時使用。",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		addJobTitle: "新增任務",
		editJobTitle: "編輯任務",
		namePlaceholder: "任務名稱",
		nameRequired: "請為任務命名。",
		scheduleTypeLabel: "排程類型",
		scheduleEveryOption: "間隔（週期）",
		scheduleCronOption: "Cron（運算式）",
		atLabel: "日期和時間",
		atRequired: "請選擇日期和時間。",
		everyLabel: "間隔秒數",
		everyRequired: "請輸入秒數，至少為 1。",
		cronLabel: "Cron 運算式",
		cronRequired: "請輸入 Cron 運算式。",
		payloadTypeLabel: "內容類型",
		systemEventOption: "系統事件",
		agentTurnOption: "AI 助理回合",
		messageLabel: "訊息",
		messageRequired: "請填寫要傳送的訊息。",
		sessionTargetLabel: "工作階段目標",
		targetIsolated: "隔離",
		targetMain: "主要",
		deleteAfterRun: "執行後刪除",
		create: "建立",
	},
	search: {
		channels: "搜尋頻道…",
	},
	status: {
		hbDisabled: "心跳已停用。啟用後才能手動執行。",
		hbNoPrompt: "未設定提示詞，心跳處於非使用狀態。請新增自訂提示詞，或在 HEARTBEAT.md 中寫入可執行的內容。",
		hbNoJob: "心跳尚無使用中的排程任務。儲存心跳設定即可重新建立。",
		at: "於 {{date}}",
		everyH: "每 {{value}} 小時",
		everyM: "每 {{value}} 分鐘",
		everyS: "每 {{value}} 秒",
		tzHelp: "留空則使用 UTC。輸入 {{tz}} 可使用本地時區。",
		tzHelpGeneric: "留空則使用 UTC。輸入如 Europe/Paris 的時區可使用本地時區。",
		running: "執行中",
		stopped: "已停止",
		jobs_one: "{{count}} 個任務",
		jobs_other: "{{count}} 個任務",
		enabled_one: "{{count}} 個已啟用",
		enabled_other: "{{count}} 個已啟用",
		next: "下次：{{date}}",
		deleteConfirm: "刪除任務「{{name}}」？",
	},
};
