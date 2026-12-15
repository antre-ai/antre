// ── Sessions Traditional Chinese (Taiwan) strings ───────────

export default {
	// Welcome card
	welcome: {
		greeting: "您好！",
		greetingWithName: "{{name}}，您好！",
		noProviders: {
			title: "尚未設定 LLM 供應商",
			description: "請先設定至少一個供應商才能開始對話。",
		},
	},

	// Session list tabs
	views: {
		cron: "排程執行",
		cronUnread_one: "排程執行，{{count}} 筆未讀",
		cronUnread_other: "排程執行，{{count}} 筆未讀",
		cronTitle: "排程執行",
		archivedCount_one: "{{count}} 個已封存工作階段",
		archivedCount_other: "{{count}} 個已封存工作階段",
		archivedTitle: "已封存",
		back: "返回工作階段",
		searchArchived: "搜尋已封存工作階段",
		noCron: "沒有排程執行。",
		noArchived: "沒有已封存工作階段。",
		noArchivedMatch: "沒有符合的已封存工作階段。",
	},

	// Session list
	list: {
		newSession: "新工作階段",
		clearAll: "清除",
		clearAllConfirm: "確定要刪除 {{count}} 個工作階段嗎？主要、Telegram 和排程工作階段將會保留。",
		clearAllConfirmPlural: "確定要刪除 {{count}} 個工作階段嗎？主要、Telegram 和排程工作階段將會保留。",
		clearing: "清除中\u2026",
		waitingApproval: "等待核准",
		sessionName: "工作階段名稱",
		collapse: "收合子工作階段",
		expand: "展開子工作階段",
		subSessions_one: "{{count}} 個子工作階段",
		subSessions_other: "{{count}} 個子工作階段",
		channelActive: "使用中的 {{channel}} 工作階段",
		channelInactive: "{{channel}} 工作階段（未使用）",
		bulkDeleteConfirm_one: "刪除 {{count}} 個工作階段？主要、頻道綁定和排程工作階段將保留。",
		bulkDeleteConfirm_other: "刪除 {{count}} 個工作階段？主要、頻道綁定和排程工作階段將保留。",
	},

	// Session header
	header: {
		fork: "分叉",
		forkTooltip: "分叉工作階段",
		share: "分享",
		shareTooltip: "分享快照",
		clear: "清除",
		clearTooltip: "清除工作階段",
		clearing: "清除中\u2026",
		delete: "刪除",
		deleteTooltip: "刪除工作階段",
		deleteConfirm: "確定要刪除此工作階段嗎？",
		deleteWorktreeConfirm: "工作目錄有未提交的變更。確定要強制刪除嗎？",
		renameTooltip: "按一下以重新命名",
		renameSessionTooltip: "重新命名工作階段",
		generateTitleTooltip: "根據對話自動產生標題",
		generateTitleFailed: "無法自動產生標題",
		autoTitle: "自動命名",
		deleteFailed: "刪除工作階段失敗",
		stopFailed: "停止回應失敗",
		stopTooltip: "停止產生回應",
		stopping: "正在停止\u2026",
		archive: "封存",
		archiveTooltip: "封存工作階段",
		unarchive: "取消封存",
		unarchiveTooltip: "取消封存工作階段",
		archiveFailed: "變更封存狀態失敗",
		markdownSaved: "已將工作階段儲存為 Markdown",
		markdownSaveFailed: "無法將工作階段儲存為 Markdown",
		saveMarkdownTooltip: "儲存為 Markdown",
		saveMarkdownLabel: "儲存 .md",
		releaseChannel: "解除頻道連結",
		releasing: "解除連結中\u2026",
		releaseFailed: "解除頻道連結失敗",
		attachedToNamedChannel: "已連結至 {{channel}}。解除連結前，執行時不會使用工具或私人脈絡。",
		attachedToChannel: "已連結至頻道。解除連結前，執行時不會使用工具或私人脈絡。",
		releasedFromNamedChannel: "已解除與 {{channel}} 的連結，可以再次使用工具與私人脈絡。",
		releasedFromChannel: "已解除頻道連結，可以再次使用工具與私人脈絡。",
		agentSwitchFailed: "切換助理失敗",
		nodeSwitchFailed: "切換執行節點失敗",
		defaultAgentSuffix: "（預設）",
		switching: "切換中\u2026",
		local: "本機",
		sshTarget: "SSH：{{target}}",
		sessionAgent: "工作階段助理",
		sessionNode: "工作階段節點",
	},

	// Session item (list)
	item: {
		activeTelegram: "使用中的 Telegram 工作階段",
		inactiveTelegram: "Telegram 工作階段（非使用中）",
		fork: "fork@{{point}}",
	},

	// Session metadata (footer)
	meta: {
		tokenUsage: "{{inTokens}} 輸入 / {{outTokens}} 輸出",
		modelProvider: "{{provider}} / {{model}}",
	},

	// Session actions
	actions: {
		clearFailed: "清除失敗",
	},

	// Share
	share: {
		linkCopied: "分享連結已複製",
		privateNotice: "私密連結包含金鑰，請僅分享給信任的對象",
		createFailed: "建立分享連結失敗",
	},

	// Search
	search: {
		noResults: "沒有結果",
		placeholder: "搜尋工作階段\u2026",
	},

	// Projects
	projects: {
		allSessions: "所有工作階段",
		noMatching: "沒有符合的專案",
		filterTooltip: "依專案篩選工作階段",
	},
	// ── Context menus ────────────────────────────────────────
	menu: {
		renameFailed: "重新命名失敗",
		moveFailed: "移動失敗",
		movedTo: "已移至 {{project}}",
		removedFromProject: "已從專案中移除",
		forkFailed: "分支失敗",
		shareFailed: "無法建立分享連結",
		shareCopied: "已複製分享連結",
		archiveFailed: "封存失敗",
		unarchiveFailed: "取消封存失敗",
		mainNotDeletable: "主要工作階段無法刪除",
		deleted: "已刪除「{{name}}」",
		undo: "復原",
		deleteFailed: "刪除工作階段失敗",
		untitled: "工作階段",
		rename: "重新命名",
		pin: "釘選",
		unpin: "取消釘選",
		moveToProject: "移至專案…",
		moveToProjectTitle: "移至專案",
		nestUnder: "巢狀於…",
		nestUnderTitle: "巢狀於",
		moveToTopLevel: "移至頂層",
		nestNoCandidates: "沒有可巢狀於其下的其他工作階段",
		nestFailed: "無法變更上層工作階段",
		noProject: "無專案",
		share: "分享…",
		openInPane: "在此對話旁開啟",
	},
	groups: {
		pinned: "已釘選",
		sessions: "工作階段",
		ungrouped: "無群組",
		new: "新增群組",
		moveTo: "移至群組…",
		moveTitle: "移至群組",
		nameLabel: "群組名稱",
		namePlaceholder: "群組名稱",
		rename: "重新命名群組",
		moveUp: "上移",
		moveDown: "下移",
		delete: "刪除群組",
		actionsFor: "{{name}} 的動作",
		failed: "無法更新工作階段清單",
		apiKey: "API 金鑰：{{name}}",
		apiKeyFallback: "API 金鑰 #{{id}}",
	},
	filters: {
		status: "依狀態篩選",
		all: "全部",
		running: "執行中",
		unread: "未讀",
		branch: "依分支篩選",
		allBranches: "所有分支",
	},
	dates: {
		today: "今天",
		yesterday: "昨天",
		week: "本週",
		older: "更早",
	},
	tree: {
		noProject: "無專案",
		newChatHere: "在此專案中新增對話",
	},
};
