// ── Hooks page Chinese (Simplified) strings ─────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "钩子",
	reloading: "重新加载中\u2026",
	introDescriptionBody: "响应生命周期事件（工具调用、消息、会话等）运行 shell 命令。它们位于",
	introDescriptionSuffix: "目录中。",
	introHookMdPrefix: "每个钩子是一个包含",
	introHookMdMiddle: "文件的目录，其中包含 TOML 前置元数据（事件、命令、要求）和可选文档。编辑下方内容并点击",
	introHookMdSuffix: "来更新。",
	flowEvent: "事件",
	flowHookScript: "钩子脚本",
	flowResult: "继续 / 修改 / 阻止",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "加载钩子中\u2026",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "不符合条件",
	statusBroken: "已损坏",
	statusActive: "活跃",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "项目",
	sourceUser: "用户",
	sourceBuiltin: "内置",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "事件",
	commandLabel: "命令",
	priorityLabel: "优先级",
	timeoutLabel: "超时",
	pathLabel: "路径",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} 次调用",
	callCount_other: "{{count}} 次调用",
	failedCount: "{{count}} 次失败",
	avgLatency: "平均 {{value}}",

	// ── Missing requirements ────────────────────────────────
	missingOs: "不支持此操作系统",
	missingBins: "缺少：{{bins}}",
	missingEnv: "环境变量：{{vars}}",
	missingFiles: "找不到脚本：{{files}}",
	brokenReason: "已停止：{{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "预览",
	tabSource: "源代码",
	noDocumentation: "此钩子没有文档。",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "在 GitHub 上查看源代码",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: '钩子 "{{name}}" 已启用',
	hookDisabled: '钩子 "{{name}}" 已禁用',
	failedAction: "失败：{{error}}",
	savedHook: '已保存 "{{name}}"',
	failedToSave: "保存失败：{{error}}",
	hooksReloaded: "钩子已重新加载",
	reloadFailed: "重新加载失败：{{error}}",
	unknownError: "未知错误",
	emptyTitle: "还没有钩子",
	emptyState:
		"在 <code>.antre/hooks/my-hook/</code> 或 <code>~/.antre/hooks/my-hook/</code> 中创建 <code>HOOK.md</code> 文件即可开始。",
};
