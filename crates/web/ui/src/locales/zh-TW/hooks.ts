// ── Hooks page Traditional Chinese (Taiwan) strings ─────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "Hook",
	reload: "重新讀取 Hook",
	reloading: "正在重新讀取…",
	intro:
		"<strong>Hook</strong> 會在某些事情發生時執行 shell 指令，例如呼叫工具、收到訊息或工作階段開始。它們位於 <code>.antre/hooks/</code> 資料夾中。",
	howItWorks: "運作方式",
	howItWorksText:
		"每個 Hook 都是一個包含 <code>HOOK.md</code> 檔案的資料夾：其中有 TOML 標頭（事件、指令、執行條件），也可以附上說明文件。要在此處修改該檔案，請開啟 Hook，再切換到<strong>原始碼</strong>分頁。",
	flowEvent: "事件",
	flowHookScript: "Hook 指令碼",
	flowResult: "繼續、修改或封鎖",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "正在載入 Hook…",
	listFailed: "無法讀取 Hook 清單",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "缺少執行條件",
	statusBroken: "已損壞",
	statusNeedsApproval: "待核准",
	needsApprovalNew: "這是新的 Hook。在你核准之前它不會執行：請先檢視它的指令和檔案。",
	needsApprovalChanged: "自你核准以來，此 Hook 的檔案已變更。在你重新核准之前它不會執行：請先檢視它的指令和檔案。",
	needsApprovalUnreadable: "Antre 無法讀取此 Hook 的所有檔案，因此不會執行它。請檢查檔案權限，然後核准。",
	approve: "核准並啟用",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "專案",
	sourceUser: "使用者",
	sourceBuiltin: "內建",
	sourceBundled: "隨 Antre 提供",
	sourceConfig: "來自 antre.toml",
	sourceMod: "來自模組",
	sourcePlugin: "來自外掛",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "事件",
	commandLabel: "指令",
	priorityLabel: "優先順序",
	timeoutLabel: "逾時時間",
	pathLabel: "路徑",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} 次呼叫",
	callCount_other: "{{count}} 次呼叫",
	failedCount_one: "{{count}} 次失敗",
	failedCount_other: "{{count}} 次失敗",
	avgLatency: "平均 {{value}}",

	// ── Missing requirements ────────────────────────────────
	missingOs: "不支援此作業系統",
	missingBins: "找不到程式：{{bins}}",
	missingEnv: "未設定環境變數：{{vars}}",
	missingFiles: "找不到指令碼：{{files}}",
	brokenReason: "已停止：{{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "預覽",
	tabSource: "原始碼",
	notSaved: "變更未儲存",
	noDocumentation: "此 Hook 沒有說明文件。",
	configHook: "此 Hook 在 <code>antre.toml</code> 中宣告：請在該檔案中變更，然後重新讀取 Hook。",
	modHook: "此 Hook 由模組提供：請參閱「<link>設定 › 模組</link>」。",
	pluginHook: "此 Hook 由 Claude Code 外掛提供：請參閱「<link>設定 › 模組</link>」。",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "在 GitHub 上檢視原始碼",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: "已啟用 Hook「{{name}}」",
	hookDisabled: "已停用 Hook「{{name}}」",
	failedAction: "無法變更「{{name}}」：{{error}}",
	savedHook: "已儲存「{{name}}」",
	failedToSave: "無法儲存「{{name}}」：{{error}}",
	hooksReloaded: "已重新讀取 Hook",
	reloadFailed: "無法重新讀取 Hook：{{error}}",
	emptyTitle: "尚無 Hook",
	emptyState:
		"在 <code>.antre/hooks/my-hook/</code> 或 <code>~/.antre/hooks/my-hook/</code> 中建立 <code>HOOK.md</code> 檔案即可開始。",
};
