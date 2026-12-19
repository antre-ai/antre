// ── Crons page Chinese (Simplified) strings ─────────────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		heartbeat: "心跳",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		enable: "启用",
		runNow: "立即运行",
		running: "运行中\u2026",
		description: "定期 AI 检查，监控你的环境并报告状态。",
		inactiveLabel: "心跳未激活：",
		lastLabel: "上次：",
		nextLabel: "下次：",
		// Schedule
		scheduleTitle: "调度",
		intervalLabel: "间隔",
		modelLabel: "模型",
		// Prompt
		promptTitle: "提示词",
		customPromptLabel: "自定义提示词（可选）",
		customPromptPlaceholder: "留空使用默认心跳提示词",
		promptSourceLabel: "有效提示词来源：",
		promptSourceConfig: "配置自定义提示词",
		promptSourceMd: "HEARTBEAT.md",
		promptSourceDefault: "无（心跳未激活）",
		maxResponseCharsLabel: "最大响应字符数",
		// Active Hours
		activeHoursTitle: "活跃时段",
		activeHoursDescription: "仅在这些时段运行心跳。",
		startLabel: "开始",
		endLabel: "结束",
		timezoneLabel: "时区",
		timezoneLocal: "本地 ({{tz}})",
		// Sandbox
		sandboxTitle: "沙盒",
		sandboxDescription: "在隔离容器中运行心跳命令。",
		enableSandbox: "启用沙盒",
		sandboxImageLabel: "沙盒镜像",
		sandboxImagePlaceholder: "默认镜像",
		sandboxSearchPlaceholder: "搜索镜像\u2026",
		// Recent Runs
		recentRunsTitle: "最近运行",
		noRunsYet: "暂无运行记录。",
		// Token display
		deliveryHint: "将 heartbeat 回复发送到渠道/聊天目标。",
		deliverToChannel: "投递到渠道",
		deliveryRequired: "启用投递时必填。账户是你配置的渠道账户 ID，聊天 ID 是目标接收者/群组 ID。",
		customPromptHintRich:
			"留空则使用工作区根目录下的 <code>HEARTBEAT.md</code>。如果该文件存在但为空或只有注释，将跳过 heartbeat LLM 运行以节省令牌。",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "定时任务",
		addJob: "+ 添加任务",
		noCronJobs: "未配置定时任务。",
		// Status bar
		statusRunning: "运行中",
		// Table headers
		headerName: "名称",
		headerNextRun: "下次运行",
		headerLastStatus: "上次状态",
		headerActions: "操作",
		headerEnabled: "已启用",
		// Actions
		edit: "编辑",
		run: "运行",
		history: "历史",
		// Run history panel
		runHistoryTitle: "运行历史：{{name}}",
		// Delete confirmation
		delivery: "投递",
		channelAccount: "渠道账户",
		chatId: "聊天 ID",
		execution: "执行",
		close: "× 关闭",
		durationMs: "{{ms}} 毫秒",
		runOnce: "运行一次",
		agentTurnHint: "使用此提示启动一次独立的代理轮次。在下方启用渠道投递即可将结果发送到聊天。",
		systemEventHint: "任务运行时，将此文本作为系统事件添加到主会话。",
		promptPlaceholder: "发送给代理的提示",
		messagePlaceholder: "发送到主会话的消息",
		modelAgentTurn: "模型（代理轮次）",
		modelAgentTurnHint: "仅用于代理轮次任务。",
		deliverOutput: "将输出投递到渠道",
		selectAccount: "选择渠道账户",
		chatIdRecipient: "聊天 ID（接收者）",
		executionTarget: "执行目标",
		host: "主机",
		sandboxOnly: "仅当执行目标为沙箱时使用。",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		addJobTitle: "添加任务",
		editJobTitle: "编辑任务",
		namePlaceholder: "任务名称",
		scheduleTypeLabel: "调度类型",
		scheduleEveryOption: "间隔（周期性）",
		scheduleCronOption: "Cron（表达式）",
		everyPlaceholder: "间隔秒数",
		timezonePlaceholder: "时区（可选，例如 Asia/Shanghai）",
		payloadTypeLabel: "载荷类型",
		systemEventOption: "系统事件",
		agentTurnOption: "代理轮次",
		messageLabel: "消息",
		sessionTargetLabel: "会话目标",
		targetIsolated: "隔离",
		targetMain: "主会话",
		deleteAfterRun: "运行后删除",
		create: "创建",
	},
	search: {
		channels: "搜索渠道…",
	},
	status: {
		hbDisabled: "心跳已禁用。启用后才能手动运行。",
		hbNoPrompt: "未配置提示词，心跳处于非活动状态。请添加自定义提示词，或在 HEARTBEAT.md 中写入可执行的内容。",
		hbNoJob: "心跳尚无活动的定时任务。保存心跳设置即可重新创建。",
		at: "于 {{date}}",
		everyH: "每 {{value}} 小时",
		everyM: "每 {{value}} 分钟",
		everyS: "每 {{value}} 秒",
		tzHelp: "留空则使用 UTC。输入 {{tz}} 可使用本地时区。",
		tzHelpGeneric: "留空则使用 UTC。输入如 Europe/Paris 的时区可使用本地时区。",
		running: "运行中",
		stopped: "已停止",
		jobs_one: "{{count}} 个任务",
		jobs_other: "{{count}} 个任务",
		enabled_one: "{{count}} 个已启用",
		enabled_other: "{{count}} 个已启用",
		next: "下次：{{date}}",
		deleteConfirm: "删除任务“{{name}}”？",
	},
};
