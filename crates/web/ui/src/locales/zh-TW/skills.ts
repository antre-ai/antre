// ── Skills page Traditional Chinese (Taiwan) strings ────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "重新整理",
	emergencyDisable: "緊急停用",
	howToWriteSkill: "如何撰寫 Skill？",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "緊急停用失敗：{{error}}",
	disabledCount: "已停用 {{count}} 個 Skills",

	// ── Connection ──────────────────────────────────────────
	notConnected: "未連線至閘道。",

	// ── Install ─────────────────────────────────────────────
	installLabel: "從儲存庫安裝",
	installPlaceholder: "owner/repo 或完整 URL（例如 anthropics/skills）",
	install: "安裝",
	installing: "安裝中\u2026",
	failedGeneric: "失敗：{{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "載入 Skills 中\u2026",
	invalid: {
		title_one: "{{count}} 個 Skill 無法載入",
		title_other: "{{count}} 個 Skills 無法載入",
		hint: "請修正下方 SKILL.md 的 frontmatter，下次重新整理時會重新載入。",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "精選儲存庫",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "已安裝的儲存庫",
	skillsOf: "{{source}} 中的 Skills",
	noRepos: "尚未安裝任何儲存庫",
	repoMenu: "{{source}} 的操作",
	remove: "移除",
	removing: "移除中…",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "已啟用的 Skills",
	countOf: "（{{count}} / {{total}}）",
	category: "類別",
	noMatch: "找不到符合的 Skills",
	noneEnabled: "沒有已啟用的 Skills",
	noneEnabledText: "請啟用一個類別，或安裝一個 Skills 儲存庫。",
	deleting: "刪除中\u2026",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} 受到保護，無法在此刪除。",
	skillMdSource: "SKILL.md 原始碼",

	// ── Metadata ────────────────────────────────────────────
	commit: "提交",

	// ── Badges ──────────────────────────────────────────────
	enabled: "已啟用",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "內建 Skills 類別",
	bundledDescription: "切換內建 Skills 的類別。停用的類別不會加入 AI 助理可參考的內容。",
	noCategories: "沒有內建 Skills",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "已安裝",
	installedReview: "已安裝 {{source}}（{{count}} 個技能）——請檢查並啟用你需要的技能。",
	exported: "已匯出 {{source}}",
	quarantineCleared: "已解除 {{source}} 的隔離",
	installingSource: "正在安裝 {{source}}…",
	mayTakeWhile: "這可能需要一點時間。",
	recipeHint: "{{title}}——告訴代理：「執行 {{name}} 設定配方」",
	setupAvailable: "可進行設定",
	author: "作者",
	version: "版本",
	homepage: "網站",
	installInProgress: "另一個安裝正在進行，請稍候……",
	installSkillFailed: "無法安裝 {{name}}：{{error}}",
	installedCount_one: "已安裝 {{count}} 個技能",
	installedCount_other: "已安裝 {{count}} 個技能",
	installAll: "全部安裝",
	exporting: "正在匯出……",
	export: "匯出",
	clearQuarantine: "解除隔離",
	quarantined: "已隔離",
	originalSource: "原始來源",
	originalCommit: "原始提交",
	importedFrom: "匯入自",
	view: "檢視",
	searchSkills: "搜尋技能……",
	categoriesEnabled: "（已啟用 {{enabled}}/{{total}}）",
	allCount: "所有類別（{{count}}）",
	skillMdBased: "基於 SKILL.md 的技能。",
	clawhub: {
		securityScan: "安全掃描：{{status}}",
		benign: "安全",
		unknownStatus: "未知",
		hasWarnings: "（有警告）",
		unknown: "未知",
		viewReport: "檢視報告",
		aiAnalysis: "AI 分析",
		loadFailed: "載入技能資訊失敗",
		installedToast: "已安裝。請在「技能」分頁中檢視並啟用該技能。",
		installFailed: "安裝失敗",
		stars_one: "{{value}} 顆星",
		stars_other: "{{value}} 顆星",
		downloads_one: "{{value}} 次下載",
		downloads_other: "{{value}} 次下載",
		installs_one: "{{value}} 次安裝",
		installs_other: "{{value}} 次安裝",
		changelog: "更新日誌（v{{version}}）",
		license: "授權條款：{{license}}",
		searchFailed: "ClawHub 搜尋失敗",
		tagline: "來自 <link>clawhub.ai</link> 的 52k+ 社群技能",
		searchPlaceholder: "搜尋 ClawHub 技能（例如 csv、weather、github）…",
		searching: "正在搜尋…",
		search: "搜尋",
		searchFailedWith: "ClawHub 搜尋失敗：{{error}}",
		tryOther: "請嘗試其他搜尋詞。",
	},
	extra: {
		deleteConfirm: "確定要刪除 Skill「{{name}}」嗎？",
		deleteConfirmText: "這會刪除整個 Skill 目錄。",
		disableAllConfirm: "立即停用所有第三方技能？",
		disableAll: "全部停用",
		enableAllConfirm_one: "即將啟用 {{count}} 個技能，確定嗎？",
		enableAllConfirm_other: "即將啟用 {{count}} 個技能，確定嗎？",
		clearQuarantineConfirm: "解除 {{source}} 的隔離？",
		searchIn: "在 {{source}} 中搜尋技能…",
		deleted: "已刪除 {{name}}",
		disabled: "已停用 {{name}}",
	},
	repos: {
		anthropic: "Anthropic 官方代理技能",
		vercelAgent: "Vercel 代理技能合集",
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
