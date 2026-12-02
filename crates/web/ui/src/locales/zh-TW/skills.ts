// ── Skills page Traditional Chinese (Taiwan) strings ────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "重新整理",
	emergencyDisable: "緊急停用",
	description:
		"從專案、個人及已安裝路徑中探索到的 SKILL.md Skills。匯入的 Skill Pack 會保持隔離，直到明確解除隔離為止。",
	howToWriteSkill: "如何撰寫 Skill？",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableConfirm: "確定要立即停用所有第三方 Skills 嗎？",
	disableAll: "全部停用",
	emergencyDisableFailed: "緊急停用失敗：{{error}}",
	disabledCount: "已停用 {{count}} 個 Skills",

	// ── Connection ──────────────────────────────────────────
	notConnected: "未連線至閘道。",

	// ── Install ─────────────────────────────────────────────
	installPlaceholder: "owner/repo 或完整 URL（例如 anthropics/skills）",
	install: "安裝",
	installing: "安裝中\u2026",
	installingSource: "正在安裝 {{source}}\u2026",
	installMayTakeWhile: "這可能需要一些時間（下載 + 掃描）。",
	installedSuccess: "已安裝 {{source}}（{{count}} 個 Skills）",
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
	noRepos: "尚未安裝任何儲存庫。",
	enabledCount: "{{enabled}}/{{total}} 已啟用",
	sha: "sha {{sha}}",
	sourceChanged: "來源已變更",
	orphanedOnDisk: "磁碟上孤立的儲存庫",
	remove: "移除",
	removing: "移除中\u2026",
	searchSkillsIn: "在 {{source}} 中搜尋 Skills\u2026",
	orphanedRepoHint: "孤立的儲存庫：請重新安裝以還原中繼資料",
	noMatchingSkills: "沒有相符的 Skills。",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "已啟用的 Skills",
	colName: "名稱",
	colDescription: "說明",
	colSource: "來源",
	deletedSkill: "已刪除 {{name}}",
	disabledSkill: "已停用 {{name}}",
	cannotDisableUnknownSource: "無法停用：未知的 Skill 來源。",
	deleteSkillConfirm: "確定要刪除 Skill「{{name}}」嗎？這會移除 SKILL.md 檔案。",
	disabling: "停用中\u2026",
	deleting: "刪除中\u2026",

	// ── Skill detail panel ──────────────────────────────────
	protected: "受保護",
	protectedCannotDelete: "Skill {{name}} 受到保護，無法從 UI 中刪除",
	trustAndEnable: "信任並啟用",
	trustSkillConfirm: "確定要信任來自 {{source}} 的 Skill「{{name}}」嗎？",
	trustFailed: "信任失敗：{{error}}",
	failedToLoad: "載入失敗：{{error}}",
	skillMdSource: "SKILL.md 原始碼",

	// ── Metadata ────────────────────────────────────────────
	author: "作者：{{name}}",
	commit: "提交：",
	commitAge: "提交時間：{{days}} 天前",
	viewSource: "檢視原始碼",
	allowedTools: "允許的工具：{{tools}}",

	// ── Badges ──────────────────────────────────────────────
	blocked: "已封鎖",
	eligible: "符合資格",
	noDeps: "未宣告相依套件",
	untrusted: "未信任",
	enabled: "已啟用",

	// ── Missing deps ────────────────────────────────────────
	missing: "缺少：{{deps}}",
	installVia: "透過 {{kind}} 安裝",
	installDepConfirm: "確定要為 {{name}} 安裝相依套件嗎？\n\n{{preview}}\n\n僅在信任此 Skill 及其來源時才繼續。",
	installedDep: "已為 {{name}} 安裝相依套件",
	installFailed: "安裝失敗：{{error}}",

	// ── Commit warning ──────────────────────────────────────
	recentCommitWarning: "近期提交警告：",
	recentCommitMessage: "此 Skill 於 {{days}} 天前更新。請將近期更新視為高風險，並在信任／啟用前檢閱差異。",

	// ── Drift warning ───────────────────────────────────────
	driftWarning: "自上次信任後來源已變更；請在重新啟用前檢閱更新內容。",

	// ── Security warning ────────────────────────────────────
	securityTitle: "\u26a0\ufe0f Skills 會在您的電腦上執行程式碼，預設請不要信任任何 Skill",
	securityIntro:
		"Skills 是社群撰寫的指令，AI 助理會<strong>以您的完整系統權限</strong>執行這些指令。熱門程度或下載次數並不代表 Skill 是安全的。惡意 Skill 可能會指示 AI 助理：",
	threat1: "在您的電腦上執行任意 shell 指令（安裝惡意軟體、加密貨幣挖礦程式、後門程式）",
	threat2: "讀取並竊取敏感資料 — SSH 金鑰、API 權杖、瀏覽器 Cookie、憑證、環境變數",
	threat3: "修改或刪除您檔案系統中的檔案，包括其他專案",
	threat4: "在您不知情的情況下透過 curl/wget 將您的資料傳送至遠端伺服器",
	securityReview:
		"啟用每個 Skill 前，請仔細檢查其原始程式碼。請完整閱讀 SKILL.md 和其中參照的所有腳本；AI 助理會代替您執行這些指令。不要僅因為某個 Skill 熱門、下載量高或出現在排行榜上就輕易信任。",
	securitySandbox:
		"啟用沙盒模式（Docker、Apple Container 或 cgroup）後，指令執行會被隔離，惡意 Skill 所能造成的損害將大幅受限。",
	dismiss: "關閉",
	disableAllThirdParty: "停用所有第三方 Skills",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "內建 Skills 類別",
	bundledDescription: "切換內建 Skills 的類別。停用的類別不會加入 AI 助理可參考的內容。",

	// ── Featured skill descriptions ─────────────────────────
	featuredOpenClaw: "來自 ClawdHub 的社群 Skills",
	featuredAnthropic: "Anthropic 官方 AI 助理 Skills",
	featuredVercelAgent: "Vercel AI 助理 Skills 集合",
	featuredVercelSkills: "Vercel Skills 工具組",
	installedBadge: "已安裝",
	installedReview: "已安裝 {{source}}（{{count}} 個技能）——請檢查並啟用你需要的技能。",
	exported: "已匯出 {{source}}",
	quarantineCleared: "已解除 {{source}} 的隔離",
	installingLabel: "正在安裝",
	mayTakeWhile: "這可能需要一點時間。",
	recipeHint: "{{title}}——告訴代理：「執行 {{name}} 設定配方」",
	setupAvailable: "可進行設定",
	authorLabel: "作者：",
	installInProgress: "另一個安裝正在進行，請稍候……",
	installSkillFailed: "無法安裝 {{name}}：{{error}}",
	installedCount_one: "已安裝 {{count}} 個技能",
	installedCount_other: "已安裝 {{count}} 個技能",
	installAll: "全部安裝",
	exporting: "正在匯出……",
	export: "匯出",
	clearQuarantine: "解除隔離",
	quarantined: "已隔離",
	originalSource: "原始來源：",
	originalCommit: "原始提交：",
	importedFrom: "匯入自：",
	view: "檢視",
	searchSkills: "搜尋技能……",
	categoriesEnabled: "（已啟用 {{enabled}}/{{total}}）",
	allCount: "全部（{{count}}）",
	skillMdBased: "基於 SKILL.md 的技能。",
	clawhub: {
		ago: {
			m: "{{count}} 分鐘前",
			h: "{{count}} 小時前",
			d: "{{count}} 天前",
			mo: "{{count}} 個月前",
			y: "{{count}} 年前",
		},
		securityScan: "安全掃描：{{status}}",
		benign: "安全",
		unknownStatus: "未知",
		hasWarnings: "（有警告）",
		unknown: "未知",
		viewReport: "檢視報告",
		aiAnalysis: "AI 分析：",
		loadFailed: "載入技能資訊失敗",
		installedToast: "已安裝。請在「技能」分頁中檢視並啟用該技能。",
		installFailed: "安裝失敗",
		downloads_one: "{{value}} 次下載",
		downloads_other: "{{value}} 次下載",
		installs_one: "{{count}} 次安裝",
		installs_other: "{{count}} 次安裝",
		changelog: "更新日誌（v{{version}}）",
		license: "授權條款：{{license}}",
		installed: "已安裝",
		installing: "正在安裝…",
		install: "安裝",
		close: "關閉",
		view: "檢視",
		searchFailed: "ClawHub 搜尋失敗",
		tagline: "來自 <link>clawhub.ai</link> 的 52k+ 社群技能",
		searchPlaceholder: "搜尋 ClawHub 技能（例如 csv、weather、github）…",
		searching: "正在搜尋…",
		search: "搜尋",
		searchFailedWith: "ClawHub 搜尋失敗：{{error}}",
		noResults: "找不到技能，請嘗試其他搜尋詞。",
	},
	extra: {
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
	},
};
