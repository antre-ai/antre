// ── Skills page Chinese (Simplified) strings ────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "技能",
	refresh: "刷新",
	emergencyDisable: "紧急禁用",
	description: "从项目、个人和已安装路径发现的基于 SKILL.md 的技能。导入的技能包会先保持隔离，直到明确解除隔离。",
	howToWriteSkill: "如何编写技能？",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableConfirm: "立即禁用所有第三方技能？",
	disableAll: "全部禁用",
	emergencyDisableFailed: "紧急禁用失败：{{error}}",
	disabledCount: "已禁用 {{count}} 个技能",

	// ── Connection ──────────────────────────────────────────
	notConnected: "未连接到网关。",

	// ── Install ─────────────────────────────────────────────
	installPlaceholder: "owner/repo 或完整 URL（例如 anthropics/skills）",
	install: "安装",
	installing: "安装中\u2026",
	installingSource: "正在安装 {{source}}...",
	installMayTakeWhile: "这可能需要一些时间（下载 + 扫描）。",
	installedSuccess: "已安装 {{source}}（{{count}} 个技能）",
	failedGeneric: "失败：{{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "加载技能中\u2026",
	invalid: {
		title_one: "{{count}} 个技能无法加载",
		title_other: "{{count}} 个技能无法加载",
		hint: "请修正下方 SKILL.md 的 frontmatter，下次刷新时技能会重新加载。",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "精选仓库",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "已安装仓库",
	noRepos: "未安装仓库。",
	enabledCount: "{{enabled}}/{{total}} 个已启用",
	sha: "sha {{sha}}",
	sourceChanged: "源已变更",
	orphanedOnDisk: "磁盘上的孤立文件",
	remove: "移除",
	removing: "移除中...",
	searchSkillsIn: "在 {{source}} 中搜索技能\u2026",
	orphanedRepoHint: "孤立仓库：重新安装以恢复元数据",
	noMatchingSkills: "没有匹配的技能。",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "已启用技能",
	colName: "名称",
	colDescription: "描述",
	colSource: "来源",
	deletedSkill: "已删除 {{name}}",
	disabledSkill: "已禁用 {{name}}",
	cannotDisableUnknownSource: "无法禁用：技能来源未知。",
	deleteSkillConfirm: '删除技能 "{{name}}"？这将移除 SKILL.md 文件。',
	disabling: "禁用中...",
	deleting: "删除中...",

	// ── Skill detail panel ──────────────────────────────────
	protected: "受保护",
	protectedCannotDelete: "技能 {{name}} 受保护，无法从 UI 删除",
	trustAndEnable: "信任并启用",
	trustSkillConfirm: '信任来自 {{source}} 的技能 "{{name}}"？',
	trustFailed: "信任失败：{{error}}",
	failedToLoad: "加载失败：{{error}}",
	skillMdSource: "SKILL.md 源代码",

	// ── Metadata ────────────────────────────────────────────
	author: "作者：{{name}}",
	commit: "提交：",
	commitAge: "提交时间：{{days}} 天前",
	viewSource: "查看源代码",
	allowedTools: "允许的工具：{{tools}}",

	// ── Badges ──────────────────────────────────────────────
	blocked: "已阻止",
	eligible: "符合条件",
	noDeps: "无依赖声明",
	untrusted: "不受信任",
	enabled: "已启用",

	// ── Missing deps ────────────────────────────────────────
	missing: "缺少：{{deps}}",
	installVia: "通过 {{kind}} 安装",
	installDepConfirm: "为 {{name}} 安装依赖？\n\n{{preview}}\n\n仅在你信任此技能及其来源时继续。",
	installedDep: "已为 {{name}} 安装依赖",
	installFailed: "安装失败：{{error}}",

	// ── Commit warning ──────────────────────────────────────
	recentCommitWarning: "近期提交警告：",
	recentCommitMessage: "此技能在 {{days}} 天前更新。将近期更新视为高风险，在信任/启用前请审查差异。",

	// ── Drift warning ───────────────────────────────────────
	driftWarning: "自上次信任以来源已变更；请在再次启用前审查更新。",

	// ── Security warning ────────────────────────────────────
	securityTitle: "\u26a0\ufe0f 技能在你的机器上运行代码 \u2014 将每个技能视为不受信任的",
	securityIntro:
		"技能是社区编写的指令，AI 代理以 <strong>你的完整系统权限</strong> 执行。流行度或下载量并不意味着技能是安全的。恶意技能可以指示代理：",
	threat1: "在你的机器上执行任意 shell 命令（安装恶意软件、挖矿程序、后门）",
	threat2: "读取和窃取敏感数据 \u2014 SSH 密钥、API 令牌、浏览器 cookie、凭据、环境变量",
	threat3: "修改或删除整个文件系统中的文件，包括其他项目",
	threat4: "在你不知情的情况下通过 curl/wget 将数据发送到远程服务器",
	securityReview:
		"在启用每个技能之前，请仔细检查源代码。阅读完整的 SKILL.md 及其引用的所有脚本 \u2014 这些是代理将代你执行的确切指令。不要仅因为技能流行、下载量高或出现在排行榜上就信任它。",
	securitySandbox:
		"启用沙盒模式（Docker、Apple Container 或 cgroup）后，命令执行将被隔离，恶意技能造成的损害将大大减少。",
	dismiss: "忽略",
	disableAllThirdParty: "禁用所有第三方技能",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "内置技能类别",
	bundledDescription: "切换内置技能类别。已禁用的类别将从代理上下文中排除。",

	// ── Featured skill descriptions ─────────────────────────
	featuredOpenClaw: "来自 ClawdHub 的社区技能",
	featuredAnthropic: "Anthropic 官方代理技能",
	featuredVercelAgent: "Vercel 代理技能合集",
	featuredVercelSkills: "Vercel 技能工具包",
	installedBadge: "已安装",
	installedReview: "已安装 {{source}}（{{count}} 个技能）——请检查并启用你需要的技能。",
	exported: "已导出 {{source}}",
	quarantineCleared: "已解除 {{source}} 的隔离",
	installingLabel: "正在安装",
	mayTakeWhile: "这可能需要一点时间。",
	recipeHint: "{{title}}——告诉代理：“运行 {{name}} 设置配方”",
	setupAvailable: "可进行设置",
	authorLabel: "作者：",
	installInProgress: "另一个安装正在进行，请稍候……",
	installSkillFailed: "无法安装 {{name}}：{{error}}",
	installedCount_one: "已安装 {{count}} 个技能",
	installedCount_other: "已安装 {{count}} 个技能",
	installAll: "全部安装",
	exporting: "正在导出……",
	export: "导出",
	clearQuarantine: "解除隔离",
	quarantined: "已隔离",
	originalSource: "原始来源：",
	originalCommit: "原始提交：",
	importedFrom: "导入自：",
	view: "查看",
	searchSkills: "搜索技能……",
	categoriesEnabled: "（已启用 {{enabled}}/{{total}}）",
	allCount: "全部（{{count}}）",
	skillMdBased: "基于 SKILL.md 的技能。",
	clawhub: {
		ago: {
			m: "{{count}} 分钟前",
			h: "{{count}} 小时前",
			d: "{{count}} 天前",
			mo: "{{count}} 个月前",
			y: "{{count}} 年前",
		},
		securityScan: "安全扫描：{{status}}",
		benign: "安全",
		unknownStatus: "未知",
		hasWarnings: "（有警告）",
		unknown: "未知",
		viewReport: "查看报告",
		aiAnalysis: "AI 分析：",
		loadFailed: "加载技能信息失败",
		installedToast: "已安装。请在“技能”标签页中查看并启用该技能。",
		installFailed: "安装失败",
		downloads_one: "{{value}} 次下载",
		downloads_other: "{{value}} 次下载",
		installs_one: "{{count}} 次安装",
		installs_other: "{{count}} 次安装",
		changelog: "更新日志（v{{version}}）",
		license: "许可证：{{license}}",
		installed: "已安装",
		installing: "正在安装…",
		install: "安装",
		close: "关闭",
		view: "查看",
		searchFailed: "ClawHub 搜索失败",
		tagline: "来自 <link>clawhub.ai</link> 的 52k+ 社区技能",
		searchPlaceholder: "搜索 ClawHub 技能（例如 csv、weather、github）…",
		searching: "正在搜索…",
		search: "搜索",
		searchFailedWith: "ClawHub 搜索失败：{{error}}",
		noResults: "未找到技能，请尝试其他搜索词。",
	},
	extra: {
		disableAllConfirm: "立即禁用所有第三方技能？",
		disableAll: "全部禁用",
		enableAllConfirm_one: "即将启用 {{count}} 个技能，确定吗？",
		enableAllConfirm_other: "即将启用 {{count}} 个技能，确定吗？",
		clearQuarantineConfirm: "解除 {{source}} 的隔离？",
		searchIn: "在 {{source}} 中搜索技能…",
		deleted: "已删除 {{name}}",
		disabled: "已禁用 {{name}}",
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
	},
};
