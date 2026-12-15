// ── Sessions Chinese (Simplified) strings ───────────────────

export default {
	// Welcome card
	welcome: {
		greeting: "你好！",
		greetingWithName: "你好，{{name}}！",
		noProviders: {
			title: "未配置 LLM 供应商",
			description: "配置至少一个供应商以开始聊天。",
		},
	},

	// Session list tabs
	views: {
		cron: "定时任务运行",
		cronUnread_one: "定时任务运行，{{count}} 条未读",
		cronUnread_other: "定时任务运行，{{count}} 条未读",
		cronTitle: "定时任务运行",
		archivedCount_one: "{{count}} 个已归档会话",
		archivedCount_other: "{{count}} 个已归档会话",
		archivedTitle: "已归档",
		back: "返回会话",
		searchArchived: "搜索已归档会话",
		noCron: "没有定时任务运行。",
		noArchived: "没有已归档会话。",
		noArchivedMatch: "没有匹配的已归档会话。",
	},

	// Session list
	list: {
		newSession: "新建会话",
		clearAll: "清除",
		clearAllConfirm: "删除 {{count}} 个会话？主会话、Telegram 和定时任务会话将保留。",
		clearAllConfirmPlural: "删除 {{count}} 个会话？主会话、Telegram 和定时任务会话将保留。",
		clearing: "清除中\u2026",
		waitingApproval: "等待批准",
		sessionName: "会话名称",
		collapse: "收起子会话",
		expand: "展开子会话",
		subSessions_one: "{{count}} 个子会话",
		subSessions_other: "{{count}} 个子会话",
		channelActive: "活跃的 {{channel}} 会话",
		channelInactive: "{{channel}} 会话（未活跃）",
		bulkDeleteConfirm_one: "删除 {{count}} 个会话？主会话、渠道绑定会话和定时任务会话将保留。",
		bulkDeleteConfirm_other: "删除 {{count}} 个会话？主会话、渠道绑定会话和定时任务会话将保留。",
	},

	// Session header
	header: {
		fork: "分叉",
		forkTooltip: "分叉会话",
		share: "分享",
		shareTooltip: "分享快照",
		clear: "清除",
		clearTooltip: "清除会话",
		clearing: "清除中\u2026",
		delete: "删除",
		deleteTooltip: "删除会话",
		deleteConfirm: "删除此会话？",
		deleteWorktreeConfirm: "工作树有未提交的更改。强制删除？",
		renameTooltip: "点击重命名",
		renameSessionTooltip: "重命名会话",
		generateTitleTooltip: "根据对话自动生成标题",
		generateTitleFailed: "自动生成标题失败",
		autoTitle: "自动命名",
		deleteFailed: "删除会话失败",
		stopFailed: "停止回复失败",
		stopTooltip: "停止生成回复",
		stopping: "正在停止\u2026",
		archive: "归档",
		archiveTooltip: "归档会话",
		unarchive: "取消归档",
		unarchiveTooltip: "取消归档会话",
		archiveFailed: "更新归档状态失败",
		markdownSaved: "已将会话保存为 Markdown",
		markdownSaveFailed: "无法将会话保存为 Markdown",
		saveMarkdownTooltip: "保存为 Markdown",
		saveMarkdownLabel: "保存 .md",
		releaseChannel: "解除频道绑定",
		releasing: "正在解除绑定\u2026",
		releaseFailed: "解除频道绑定失败",
		attachedToNamedChannel: "已绑定到 {{channel}}。解除绑定前，运行时无法使用工具或私人上下文。",
		attachedToChannel: "已绑定到频道。解除绑定前，运行时无法使用工具或私人上下文。",
		releasedFromNamedChannel: "已解除与 {{channel}} 的绑定。现在可以再次使用工具和私人上下文。",
		releasedFromChannel: "已解除频道绑定。现在可以再次使用工具和私人上下文。",
		agentSwitchFailed: "切换代理失败",
		nodeSwitchFailed: "切换节点失败",
		defaultAgentSuffix: "（默认）",
		switching: "切换中\u2026",
		local: "本地",
		sshTarget: "SSH：{{target}}",
		sessionAgent: "会话代理",
		sessionNode: "会话节点",
	},

	// Session item (list)
	item: {
		activeTelegram: "活跃 Telegram 会话",
		inactiveTelegram: "Telegram 会话（不活跃）",
		fork: "fork@{{point}}",
	},

	// Session metadata (footer)
	meta: {
		tokenUsage: "{{inTokens}} 输入 / {{outTokens}} 输出",
		modelProvider: "{{provider}} / {{model}}",
	},

	// Session actions
	actions: {
		clearFailed: "清除失败",
	},

	// Share
	share: {
		linkCopied: "分享链接已复制",
		privateNotice: "私密链接包含密钥，仅与信任的人分享",
		createFailed: "创建分享链接失败",
	},

	// Search
	search: {
		noResults: "无结果",
		placeholder: "搜索会话\u2026",
	},

	// Projects
	projects: {
		allSessions: "所有会话",
		noMatching: "没有匹配的项目",
		filterTooltip: "按项目筛选会话",
	},
	// ── Context menus ────────────────────────────────────────
	menu: {
		renameFailed: "重命名失败",
		moveFailed: "移动失败",
		movedTo: "已移动到 {{project}}",
		removedFromProject: "已从项目中移除",
		forkFailed: "分叉失败",
		shareFailed: "无法创建分享链接",
		shareCopied: "已复制分享链接",
		archiveFailed: "归档失败",
		unarchiveFailed: "取消归档失败",
		mainNotDeletable: "主会话无法删除",
		deleted: "已删除“{{name}}”",
		undo: "撤销",
		deleteFailed: "删除会话失败",
		untitled: "会话",
		rename: "重命名",
		pin: "置顶",
		unpin: "取消置顶",
		moveToProject: "移动到项目…",
		moveToProjectTitle: "移动到项目",
		nestUnder: "嵌套到…",
		nestUnderTitle: "嵌套到",
		moveToTopLevel: "移到顶层",
		nestNoCandidates: "没有可嵌套到的其他会话",
		nestFailed: "无法更改父会话",
		noProject: "无项目",
		share: "分享…",
		openInPane: "在此对话旁打开",
	},
	groups: {
		pinned: "已置顶",
		sessions: "会话",
		ungrouped: "无分组",
		new: "新建分组",
		moveTo: "移动到分组…",
		moveTitle: "移动到分组",
		nameLabel: "分组名称",
		namePlaceholder: "分组名称",
		rename: "重命名分组",
		moveUp: "上移",
		moveDown: "下移",
		delete: "删除分组",
		actionsFor: "{{name}} 的操作",
		failed: "无法更新会话列表",
		apiKey: "API 密钥：{{name}}",
		apiKeyFallback: "API 密钥 #{{id}}",
	},
	filters: {
		status: "按状态筛选",
		all: "全部",
		running: "运行中",
		unread: "未读",
		branch: "按分支筛选",
		allBranches: "所有分支",
	},
	dates: {
		today: "今天",
		yesterday: "昨天",
		week: "本周",
		older: "更早",
	},
	tree: {
		noProject: "无项目",
		newChatHere: "在此项目中新建对话",
	},
};
