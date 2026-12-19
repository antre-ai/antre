// ── Skills page Traditional Chinese (Taiwan) strings ────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "技能",
	refresh: "重新整理",
	emergencyDisable: "停用第三方技能",
	howToWriteSkill: "如何撰寫技能",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "無法停用第三方技能：{{error}}",
	disabledCount_one: "已停用 {{count}} 個技能",
	disabledCount_other: "已停用 {{count}} 個技能",

	// ── Install ─────────────────────────────────────────────
	installLabel: "從儲存庫安裝",
	installPlaceholder: "owner/repo 或完整 URL（例如 anthropics/skills）",
	install: "安裝",
	installing: "正在安裝…",
	installFailed: "無法安裝 {{name}}：{{error}}",
	openFailed: "無法開啟技能：{{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "正在載入技能…",
	loadFailed: "無法載入技能",
	invalid: {
		title_one: "無法載入 {{count}} 個技能",
		title_other: "無法載入 {{count}} 個技能",
		hint: "請修正下方每個 SKILL.md 檔案的標頭，然後重新整理。",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "精選儲存庫",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "已安裝的儲存庫",
	skillsOf: "{{source}} 中的技能",
	noRepos: "尚無儲存庫",
	noSkillsInRepo: "此儲存庫中沒有技能",
	repoUnreadable: "無法讀取此儲存庫的技能",
	orphaned: "此資料夾不在已安裝儲存庫的清單中，其中的技能不會被使用。請將其移除，或重新安裝該儲存庫。",
	actionsFor: "{{name}} 的操作",
	remove: "移除",
	removing: "正在移除…",
	removeFailed: "無法移除 {{name}}：{{error}}",

	// ── Skills of this machine ────────────────────────────────
	availableTitle: "可用的技能",
	countOf: "{{count}} / {{total}}",
	enabledOf_one: "已啟用 {{count}} / {{total}}",
	enabledOf_other: "已啟用 {{count}} / {{total}}",
	category: "類別",
	noMatch: "沒有符合的技能",
	showAll: "顯示所有技能",
	noneYet: "尚無技能",
	noneYetText: "請安裝一個技能儲存庫，或在 ClawHub 上尋找技能。",
	source: {
		personal: "個人",
		project: "專案",
		plugin: "外掛",
		registry: "儲存庫",
		bundled: "內建",
	},
	deleting: "正在刪除…",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} 受到保護，無法在此刪除。",
	skillMdSource: "SKILL.md 原始碼",

	// ── Metadata ────────────────────────────────────────────
	commit: "提交",

	// ── Badges ──────────────────────────────────────────────
	on: "已啟用",
	off: "已停用",
	protected: "受保護",
	trusted: "受信任",
	trustedOf: "{{total}} 個中有 {{count}} 個受信任",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "內建技能類別",
	bundledDescription: "代理看不到已停用類別中的技能。",
	noCategories: "沒有內建技能",
	categoriesFailed: "無法載入類別",
	categoryFailed: "無法變更 {{name}}：{{error}}",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "已安裝",
	installedReview_one: "已安裝 {{source}}，包含 {{count}} 個技能。請先檢查，再啟用你需要的技能。",
	installedReview_other: "已安裝 {{source}}，包含 {{count}} 個技能。請先檢查，再啟用你需要的技能。",
	exported: "已匯出 {{source}}",
	exportFailed: "無法匯出 {{name}}：{{error}}",
	bundlePath: "封存檔的路徑",
	quarantineCleared: "已解除 {{source}} 的隔離",
	quarantineKept: "無法解除 {{name}} 的隔離：{{error}}",
	installingSource: "正在安裝 {{source}}…",
	mayTakeWhile: "這可能需要一點時間。",
	recipeHint: "{{title}}——告訴代理：「執行 {{name}} 設定配方」",
	setupAvailable: "可進行設定",
	author: "作者",
	version: "版本",
	homepage: "網站",
	enableSkillFailed: "無法啟用 {{name}}：{{error}}",
	disableSkillFailed: "無法停用 {{name}}：{{error}}",
	deleteSkillFailed: "無法刪除 {{name}}：{{error}}",
	enabledCount_one: "已啟用 {{count}} 個技能",
	enabledCount_other: "已啟用 {{count}} 個技能",
	enableAll: "全部啟用",
	exporting: "正在匯出…",
	export: "匯出",
	clearQuarantine: "解除隔離",
	quarantined: "已隔離",
	quarantinedCannotEnable: "請先解除隔離。",
	originalSource: "原始來源",
	originalCommit: "原始提交",
	importedFrom: "匯入自",
	view: "檢視",
	searchSkills: "搜尋技能…",
	allCount: "所有類別（{{count}}）",
	skillMdBased: "技能透過 SKILL.md 檔案教代理完成某項任務。",
	clawhub: {
		securityScan: "安全掃描：{{status}}",
		verdict: {
			benign: "未發現威脅",
			clean: "未發現威脅",
			suspicious: "可疑",
			malicious: "惡意",
			pending: "進行中",
			unknown: "不明",
		},
		hasWarnings: "{{verdict}}（有警告）",
		viewReport: "檢視報告",
		aiAnalysis: "AI 分析",
		loadFailed: "無法從 ClawHub 載入此技能",
		installed: "已安裝",
		installedNews: "已安裝 {{name}}。在你啟用之前，它會保持停用。",
		installedText: "在「技能」分頁中啟用之前，它會保持停用。",
		openPage: "在 ClawHub 上檢視",
		usage: "使用情況",
		stars_one: "{{value}} 顆星",
		stars_other: "{{value}} 顆星",
		downloads_one: "{{value}} 次下載",
		downloads_other: "{{value}} 次下載",
		installs_one: "{{value}} 次安裝",
		installs_other: "{{value}} 次安裝",
		changelog: "更新日誌（v{{version}}）",
		license: "授權條款",
		searchFailed: "ClawHub 搜尋失敗",
		tagline: "來自 <link>clawhub.ai</link> 的 52,000 多個社群技能",
		searchPlaceholder: "搜尋 ClawHub 技能（例如 csv、weather、github）…",
		searching: "正在搜尋…",
		search: "搜尋",
		tryOther: "請嘗試其他搜尋詞。",
	},
	extra: {
		deleteConfirm: "要刪除技能「{{name}}」嗎？",
		deleteConfirmText: "其整個資料夾都會被刪除：SKILL.md 以及旁邊的檔案。此操作無法復原。",
		deleteSkill: "刪除技能",
		disableAllConfirm: "要停用所有第三方技能嗎？",
		disableAllText: "來自儲存庫和 ClawHub 的技能會立即停用。內建技能和你自己的技能不受影響。",
		disableAll: "全部停用",
		enableAllConfirm_one: "要啟用 {{source}} 的 {{count}} 個技能嗎？",
		enableAllConfirm_other: "要啟用 {{source}} 的 {{count}} 個技能嗎？",
		enableAllText: "代理會遵循這些技能的指示：請只啟用你信任的技能。",
		clearQuarantineConfirm: "要解除 {{source}} 的隔離嗎？",
		clearQuarantineText: "之後就可以啟用其中的技能。請先檢查：它們來自匯入的封存檔，或在你信任之後有所變更。",
		removeRepoConfirm: "要移除 {{source}} 嗎？",
		removeRepoText_one: "其中的 {{count}} 個技能會被刪除，代理將無法再使用。",
		removeRepoText_other: "其中的 {{count}} 個技能會被刪除，代理將無法再使用。",
		removeFolderText: "其資料夾會被刪除。",
		removeRepo: "移除儲存庫",
		searchIn: "在 {{source}} 中搜尋技能…",
		deleted: "已刪除 {{name}}",
		disabled: "已停用 {{name}}",
		enabled: "已啟用 {{name}}",
	},
	repos: {
		anthropic: "Anthropic 官方技能",
		vercelAgent: "Vercel 技能合輯",
		vercel: "Vercel 技能工具包",
		gbrain: "用於代理記憶的混合搜尋知識圖譜",
	},
	categories: {
		apple: {
			label: "Apple",
			description: "Apple 生態系（捷徑、HomeKit）",
		},
		audio: {
			label: "音訊",
			description: "音訊處理與音樂",
		},
		autonomousAiAgents: {
			label: "自主 AI 代理",
			description: "多代理編排",
		},
		creative: {
			label: "創意",
			description: "寫作、藝術與內容創作",
		},
		dataScience: {
			label: "資料科學",
			description: "資料分析與視覺化",
		},
		devops: {
			label: "DevOps",
			description: "基礎設施、CI/CD 與部署",
		},
		dogfood: {
			label: "內部工具",
			description: "內部工具與自我參照",
		},
		email: {
			label: "電子郵件",
			description: "郵件管理與自動化",
		},
		gaming: {
			label: "遊戲",
			description: "遊戲開發與遊戲工具",
		},
		github: {
			label: "GitHub",
			description: "GitHub 工作流程與整合",
		},
		media: {
			label: "媒體",
			description: "影像、影片與媒體處理",
		},
		messaging: {
			label: "訊息",
			description: "聊天平台與訊息",
		},
		mlops: {
			label: "MLOps",
			description: "機器學習訓練、微調與部署",
		},
		noteTaking: {
			label: "筆記",
			description: "筆記與知識管理",
		},
		productivity: {
			label: "生產力",
			description: "任務管理與工作流程",
		},
		research: {
			label: "研究",
			description: "學術論文與網路研究",
		},
		smartHome: {
			label: "智慧家庭",
			description: "家庭自動化與物聯網",
		},
		socialMedia: {
			label: "社群媒體",
			description: "社群平台整合",
		},
		softwareDevelopment: {
			label: "軟體開發",
			description: "程式設計、測試與開發工具",
		},
		other: {
			label: "其他",
		},
	},
};
