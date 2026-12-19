// ── Skills page Chinese (Simplified) strings ────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "技能",
	refresh: "刷新",
	emergencyDisable: "紧急禁用",
	howToWriteSkill: "如何编写技能？",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "紧急禁用失败：{{error}}",
	disabledCount_one: "已禁用 {{count}} 个技能",
	disabledCount_other: "已禁用 {{count}} 个技能",

	// ── Install ─────────────────────────────────────────────
	installLabel: "从仓库安装",
	installPlaceholder: "owner/repo 或完整 URL（例如 anthropics/skills）",
	install: "安装",
	installing: "安装中\u2026",
	installFailed: "未能安装 {{name}}：{{error}}",
	failedGeneric: "失败：{{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "加载技能中\u2026",
	loadFailed: "无法加载技能",
	invalid: {
		title_one: "{{count}} 个技能无法加载",
		title_other: "{{count}} 个技能无法加载",
		hint: "请修正下方 SKILL.md 的 frontmatter，下次刷新时技能会重新加载。",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "精选仓库",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "已安装仓库",
	skillsOf: "{{source}} 中的技能",
	noRepos: "未安装仓库",
	noSkillsInRepo: "此仓库中没有技能",
	repoUnreadable: "无法读取此仓库的技能",
	orphaned: "此文件夹不在已安装仓库的列表中，其中的技能不会被使用。请将其移除，或重新安装该仓库。",
	actionsFor: "{{name}} 的操作",
	remove: "移除",
	removing: "移除中…",
	removeFailed: "未能移除 {{name}}：{{error}}",

	// ── Skills of this machine ────────────────────────────────
	availableTitle: "可用技能",
	countOf: "{{count}} / {{total}}",
	enabledOf_one: "已启用 {{count}} / {{total}}",
	enabledOf_other: "已启用 {{count}} / {{total}}",
	category: "类别",
	noMatch: "未找到匹配的技能",
	showAll: "显示所有技能",
	noneYet: "还没有技能",
	noneYetText: "请安装一个技能仓库，或在 ClawHub 上查找技能。",
	source: {
		personal: "个人",
		project: "项目",
		plugin: "插件",
		registry: "仓库",
		bundled: "内置",
	},
	deleting: "删除中...",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} 受保护，无法在此删除。",
	skillMdSource: "SKILL.md 源代码",

	// ── Metadata ────────────────────────────────────────────
	commit: "提交",

	// ── Badges ──────────────────────────────────────────────
	on: "已启用",
	off: "已关闭",
	protected: "受保护",
	trusted: "受信任",
	trustedOf: "{{total}} 个中有 {{count}} 个受信任",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "内置技能类别",
	bundledDescription: "代理看不到已关闭类别中的技能。",
	noCategories: "没有内置技能",
	categoriesFailed: "无法加载类别",
	categoryFailed: "{{name}} 未更改：{{error}}",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "已安装",
	installedReview_one: "已安装 {{source}}，包含 {{count}} 个技能。请先检查，再启用你需要的技能。",
	installedReview_other: "已安装 {{source}}，包含 {{count}} 个技能。请先检查，再启用你需要的技能。",
	exported: "已导出 {{source}}",
	exportFailed: "未能导出 {{name}}：{{error}}",
	bundlePath: "导出包的路径",
	quarantineCleared: "已解除 {{source}} 的隔离",
	quarantineKept: "{{name}} 仍处于隔离状态：{{error}}",
	installingSource: "正在安装 {{source}}…",
	mayTakeWhile: "这可能需要一点时间。",
	recipeHint: "{{title}}——告诉代理：“运行 {{name}} 设置配方”",
	setupAvailable: "可进行设置",
	author: "作者",
	version: "版本",
	homepage: "网站",
	enableSkillFailed: "未能启用 {{name}}：{{error}}",
	disableSkillFailed: "未能禁用 {{name}}：{{error}}",
	deleteSkillFailed: "未能删除 {{name}}：{{error}}",
	enabledCount_one: "已启用 {{count}} 个技能",
	enabledCount_other: "已启用 {{count}} 个技能",
	enableAll: "全部启用",
	exporting: "正在导出……",
	export: "导出",
	clearQuarantine: "解除隔离",
	quarantined: "已隔离",
	quarantinedCannotEnable: "请先解除隔离。",
	originalSource: "原始来源",
	originalCommit: "原始提交",
	importedFrom: "导入自",
	view: "查看",
	searchSkills: "搜索技能……",
	allCount: "全部类别（{{count}}）",
	skillMdBased: "基于 SKILL.md 的技能。",
	clawhub: {
		securityScan: "安全扫描：{{status}}",
		verdict: {
			benign: "未发现威胁",
			clean: "未发现威胁",
			suspicious: "可疑",
			malicious: "恶意",
			pending: "进行中",
			unknown: "未知",
		},
		hasWarnings: "（有警告）",
		viewReport: "查看报告",
		aiAnalysis: "AI 分析",
		loadFailed: "无法从 ClawHub 加载此技能",
		installed: "已安装",
		installFailed: "未能安装 {{name}}：{{error}}",
		installedNews: "已安装 {{name}}。在你启用之前，它将保持关闭。",
		installedText: "在“设置 › 技能”中启用之前，它将保持关闭。",
		openPage: "在 ClawHub 上查看",
		usage: "使用情况",
		stars_one: "{{value}} 个星标",
		stars_other: "{{value}} 个星标",
		downloads_one: "{{value}} 次下载",
		downloads_other: "{{value}} 次下载",
		installs_one: "{{value}} 次安装",
		installs_other: "{{value}} 次安装",
		changelog: "更新日志（v{{version}}）",
		license: "许可证",
		searchFailed: "ClawHub 搜索失败",
		tagline: "来自 <link>clawhub.ai</link> 的 52k+ 社区技能",
		searchPlaceholder: "搜索 ClawHub 技能（例如 csv、weather、github）…",
		searching: "正在搜索…",
		search: "搜索",
		tryOther: "请尝试其他搜索词。",
	},
	extra: {
		deleteConfirm: "删除技能“{{name}}”？",
		deleteConfirmText: "这将删除整个技能目录。",
		disableAllConfirm: "立即禁用所有第三方技能？",
		disableAllText: "来自仓库和 ClawHub 的技能会立即停用。内置技能和你自己的技能不受影响。",
		disableAll: "全部禁用",
		enableAllConfirm_one: "启用 {{source}} 的 {{count}} 个技能？",
		enableAllConfirm_other: "启用 {{source}} 的 {{count}} 个技能？",
		enableAllText: "代理会遵循这些技能的指令：请只启用你信任的技能。",
		clearQuarantineConfirm: "解除 {{source}} 的隔离？",
		clearQuarantineText: "之后就可以启用其中的技能。请先检查：它们来自导入的技能包，或在你信任之后发生了变化。",
		removeRepoConfirm: "移除 {{source}}？",
		removeRepoText_one: "其中的 {{count}} 个技能会被删除，代理将无法再使用。",
		removeRepoText_other: "其中的 {{count}} 个技能会被删除，代理将无法再使用。",
		removeFolderText: "其文件夹会被删除。",
		removeRepo: "移除仓库",
		searchIn: "在 {{source}} 中搜索技能…",
		deleted: "已删除 {{name}}",
		disabled: "已禁用 {{name}}",
		enabled: "已启用 {{name}}",
	},
	repos: {
		anthropic: "Anthropic 官方代理技能",
		vercelAgent: "Vercel 代理技能合集",
		vercel: "Vercel 技能工具包",
		gbrain: "用于代理记忆的混合搜索知识图谱",
	},
	categories: {
		apple: {
			label: "Apple",
			description: "Apple 生态（快捷指令、HomeKit）",
		},
		audio: {
			label: "音频",
			description: "音频处理与音乐",
		},
		autonomousAiAgents: {
			label: "自主 AI 代理",
			description: "多代理编排",
		},
		creative: {
			label: "创意",
			description: "写作、艺术与内容创作",
		},
		dataScience: {
			label: "数据科学",
			description: "数据分析与可视化",
		},
		devops: {
			label: "DevOps",
			description: "基础设施、CI/CD 与部署",
		},
		dogfood: {
			label: "内部工具",
			description: "内部工具与自我参照",
		},
		email: {
			label: "电子邮件",
			description: "邮件管理与自动化",
		},
		gaming: {
			label: "游戏",
			description: "游戏开发与游戏工具",
		},
		github: {
			label: "GitHub",
			description: "GitHub 工作流与集成",
		},
		media: {
			label: "媒体",
			description: "图像、视频与媒体处理",
		},
		messaging: {
			label: "消息",
			description: "聊天平台与消息",
		},
		mlops: {
			label: "MLOps",
			description: "机器学习训练、微调与部署",
		},
		noteTaking: {
			label: "笔记",
			description: "笔记与知识管理",
		},
		productivity: {
			label: "效率",
			description: "任务管理与工作流",
		},
		research: {
			label: "研究",
			description: "学术论文与网络研究",
		},
		smartHome: {
			label: "智能家居",
			description: "家庭自动化与物联网",
		},
		socialMedia: {
			label: "社交媒体",
			description: "社交平台集成",
		},
		softwareDevelopment: {
			label: "软件开发",
			description: "编码、测试与开发工具",
		},
		other: {
			label: "其他",
		},
	},
};
