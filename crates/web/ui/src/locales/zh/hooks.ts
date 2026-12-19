// ── Hooks page Chinese (Simplified) strings ─────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "钩子",
	reload: "重新读取钩子",
	reloading: "正在重新读取…",
	intro:
		"<strong>钩子</strong>会在发生某些事情时运行 shell 命令，例如调用工具、收到消息或会话开始。它们位于 <code>.antre/hooks/</code> 文件夹中。",
	howItWorks: "工作原理",
	howItWorksText:
		"每个钩子是一个包含 <code>HOOK.md</code> 文件的文件夹：其中有 TOML 头部（事件、命令、运行条件），还可以附上文档。要在此处修改该文件，请打开钩子，然后切换到<strong>源代码</strong>标签页。",
	flowEvent: "事件",
	flowHookScript: "钩子脚本",
	flowResult: "继续、修改或阻止",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "正在加载钩子…",
	listFailed: "无法读取钩子列表",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "缺少运行条件",
	statusBroken: "已损坏",
	statusNeedsApproval: "待批准",
	needsApprovalNew: "这是一个新钩子。在你批准之前它不会运行：请先查看它的命令和文件。",
	needsApprovalChanged: "自你批准以来，此钩子的文件已更改。在你重新批准之前它不会运行：请先查看它的命令和文件。",
	needsApprovalUnreadable: "Antre 无法读取此钩子的全部文件，因此不会运行它。请检查文件权限，然后批准。",
	approve: "批准并启用",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "项目",
	sourceUser: "用户",
	sourceBuiltin: "内置",
	sourceBundled: "随 Antre 提供",
	sourceConfig: "来自 antre.toml",
	sourceMod: "来自模组",
	sourcePlugin: "来自插件",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "事件",
	commandLabel: "命令",
	priorityLabel: "优先级",
	timeoutLabel: "超时时间",
	pathLabel: "路径",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} 次调用",
	callCount_other: "{{count}} 次调用",
	failedCount_one: "{{count}} 次失败",
	failedCount_other: "{{count}} 次失败",
	avgLatency: "平均 {{value}}",

	// ── Missing requirements ────────────────────────────────
	missingOs: "不支持此操作系统",
	missingBins: "找不到程序：{{bins}}",
	missingEnv: "未设置环境变量：{{vars}}",
	missingFiles: "找不到脚本：{{files}}",
	brokenReason: "已停止：{{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "预览",
	tabSource: "源代码",
	notSaved: "更改未保存",
	noDocumentation: "此钩子没有文档。",
	configHook: "此钩子在 <code>antre.toml</code> 中声明：请在该文件中更改，然后重新读取钩子。",
	modHook: "此钩子由模组提供：请参阅“<link>设置 › 模组</link>”。",
	pluginHook: "此钩子由 Claude Code 插件提供：请参阅“<link>设置 › 模组</link>”。",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "在 GitHub 上查看源代码",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: "钩子“{{name}}”已启用",
	hookDisabled: "钩子“{{name}}”已停用",
	failedAction: "无法更改“{{name}}”：{{error}}",
	savedHook: "已保存“{{name}}”",
	failedToSave: "无法保存“{{name}}”：{{error}}",
	hooksReloaded: "已重新读取钩子",
	reloadFailed: "无法重新读取钩子：{{error}}",
	emptyTitle: "暂无钩子",
	emptyState:
		"在 <code>.antre/hooks/my-hook/</code> 或 <code>~/.antre/hooks/my-hook/</code> 中创建 <code>HOOK.md</code> 文件即可开始。",
};
