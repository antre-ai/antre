// ── MCP page Traditional Chinese (Taiwan) strings ───────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "重新整理",
	introTitle: "MCP (Model Context Protocol)",
	introDescription: "工具透過外部功能擴充 AI 助理 — 檔案存取、網頁擷取、資料庫查詢、程式碼搜尋等。",
	flowAgent: "AI 助理",
	flowAntre: "Antre",
	flowLocalProcess: "本機 MCP 處理程序",
	flowExternalApi: "外部 API",
	introDetail:
		"每個工具都會以<strong>本機處理程序</strong>的形式在您的裝置上執行（透過 npm/uvx 啟動）。Antre 透過 stdio 連線，該處理程序會使用您的權杖代為發出對外 API 請求。不會將任何資料傳送到第三方 MCP 主機。",

	// ── Security warning ────────────────────────────────────
	securityTitle: "\u26a0\ufe0f MCP 伺服器會以本機處理程序執行 — 請在啟用前仔細檢查",
	securityPrivileges:
		"每個 MCP 伺服器都以<strong>您的完整系統權限</strong>執行。惡意或遭入侵的伺服器可以讀取檔案、竊取憑證或執行任意指令 — 就像任何本機處理程序一樣。",
	securityReview:
		"<strong>請務必仔細檢查</strong>任何 MCP 伺服器的原始碼。只安裝您信任的作者所開發的伺服器，並保持更新。",
	securityTokens:
		"啟用伺服器後，Antre 會把工具定義加入每個對話工作階段的上下文，並消耗 token。請只啟用確實需要的伺服器。",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "熱門 MCP 伺服器",
	browseAll: "在 GitHub 上瀏覽所有伺服器 \u2192",
	configRequired: "需要設定",
	adding: "新增中\u2026",
	confirm: "確認",

	// ── Featured server descriptions ────────────────────────
	featured: {
		filesystemDesc: "具有可設定存取控制的安全檔案操作",
		filesystemHint: "最後一個參數是允許存取的目錄路徑",
		memoryDesc: "以知識圖譜為基礎的持久記憶系統",
		githubDesc: "GitHub API 整合 — 儲存庫、議題、PR、程式碼搜尋",
		githubHint: "需要 GitHub 個人存取權杖",
		linearDesc: "支援瀏覽器 OAuth 的遠端 Linear MCP 伺服器",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "參數",
	envVarsLabel: "環境變數（每行一組 KEY=VALUE）",

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "新增自訂 MCP 伺服器",
	stdioLocal: "Stdio（本機）",
	sseRemote: "SSE（遠端）",
	commandLabel: "指令",
	commandPlaceholder: "npx -y mcp-remote https://mcp.example.com/mcp",
	serverUrlLabel: "伺服器 URL",
	serverUrlPlaceholder: "https://mcp.example.com/mcp",
	nameLabel: "名稱：",
	editableAfterAdding: "（新增後可編輯）",
	hideEnvVars: "隱藏環境變數",
	showEnvVars: "+ 環境變數",
	envVarsPlaceholder: "API_KEY=sk-...",

	// ── Server card ─────────────────────────────────────────
	edit: "編輯",
	restart: "重新啟動",
	toolCount: "{{count}} 個工具",
	toolCountPlural: "{{count}} 個工具",
	tokenEstimate: "約 {{tokens}} 個 token",
	loadingTools: "載入工具中\u2026",
	noTools: "此伺服器未提供任何工具。",

	// ── Configured servers section ──────────────────────────
	configuredTitle: "已設定的 MCP 伺服器",
	noServersConfigured: "尚未設定 MCP 工具。請從上方的熱門清單中新增，或輸入自訂指令。",
	loadingServers: "載入 MCP 伺服器中\u2026",

	// ── Toast messages ──────────────────────────────────────
	addedServer: "已新增 MCP 工具「{{name}}」",
	failedToAdd: "新增「{{name}}」失敗：{{error}}",
	failedGeneric: "失敗：{{error}}",
	restarted: "已重新啟動「{{name}}」",
	updated: "已更新「{{name}}」",
	failedToUpdate: "更新失敗：{{error}}",
	removed: "已移除「{{name}}」",
	removeConfirm: "這將停止並移除「{{name}}」MCP 工具。此操作無法復原。",
	timeoutPositive: "逾時必須是正數",
	requestTimeoutPositive: "MCP 請求逾時必須是正數",
	settingsSaved: "已儲存 MCP 設定。重新啟動伺服器後生效。",
	oauthHint: "新增後，點擊啟用並完成 OAuth",
	urlRequired: "需要 URL",
	headersLabel: "請求標頭（每行一個 KEY=VALUE）",
	envLabel: "環境變數（每行一個 KEY=VALUE）",
	streamableHttp: "可串流 HTTP",
	sseUrlHint:
		"如果伺服器需要 OAuth，啟用或重新啟動時瀏覽器會開啟登入頁面。URL 查詢參數可以使用設定 → 環境變數中的 <code>$NAME</code> 或 <code>${NAME}</code> 預留位置。",
	requestHeaders: "請求標頭（選填，每行一個 KEY=VALUE）",
	headersHint:
		"選填的請求標頭會傳送到遠端 MCP 主機。儲存後的標頭值會被隱藏，值可以使用 <code>$NAME</code> 或 <code>${NAME}</code> 預留位置。",
	timeoutOverrideOptional: "逾時覆寫（秒，選填）",
	useGlobalDefault: "使用全域預設值",
	oauthRequiredFor: "「{{name}}」需要 OAuth",
	serverDisabled: "已停用「{{name}}」",
	serverEnabled: "已啟用「{{name}}」",
	oauthStarted: "已為「{{name}}」啟動 OAuth",
	reauthFailed: "重新驗證失敗：{{error}}",
	commandRequired: "需要指令",
	toolCountLabel_one: "{{count}} 個工具",
	toolCountLabel_other: "{{count}} 個工具",
	authFailed: "驗證失敗",
	oauthRequired: "需要 OAuth",
	reauth: "重新驗證",
	transport: "傳輸方式",
	currentUrl: "目前 URL",
	urlHidden: "（在 API 傳回去識別化文字前隱藏已儲存的 URL）",
	replaceUrl: "取代 URL（留空則保留目前 URL）",
	replaceUrlHint:
		"留空則保留已儲存的 URL。查詢參數可以使用 <code>$NAME</code> 或 <code>${NAME}</code> 預留位置。如需 OAuth，會在啟用伺服器時在瀏覽器中進行。",
	currentHeaders: "目前請求標頭",
	keepHeaders: "保留已儲存的請求標頭",
	clearHeaders: "清除已儲存的請求標頭",
	replaceHeaders: "取代請求標頭（選填，每行一個 KEY=VALUE）",
	clearHeadersWarning: "現在儲存會刪除此遠端伺服器的所有已儲存請求標頭。",
	replaceHeadersHint:
		"留空則保留已儲存的請求標頭。輸入新行可取代它們，或點擊<strong>清除已儲存的請求標頭</strong>將其全部刪除。使用 <code>$NAME</code> 或 <code>${NAME}</code> 參照環境變數值。",
	currentEnv: "目前環境變數",
	keepEnv: "保留已儲存的環境變數",
	clearEnv: "清除已儲存的環境變數",
	replaceEnv: "取代環境變數值（每行一個 KEY=VALUE）",
	clearEnvWarning: "現在儲存會刪除此 stdio 伺服器的所有已儲存環境變數。",
	envHint: "已儲存的值會被隱藏。留空可保留現有環境變數；只為需要取代的鍵填寫值。",
	timeoutOverride: "逾時覆寫（秒）",
	hidden: "（已隱藏）",
	headersShort: "請求標頭",
	readOnly: "唯讀",
	noServers: "未設定 MCP 工具。",
	requestTimeout: "請求逾時",
	requestTimeoutHint: "控制 Antre 等待 MCP 伺服器回應的時長。",
	timeoutSeconds: "逾時（秒）",
	introShort: "工具為 AI 代理擴充外部能力。",
	flowLocalRemote: "本機/遠端 MCP",
	supportsBoth: "同時支援<strong>本機 stdio MCP 程序</strong>和<strong>遠端可串流 HTTP/SSE 伺服器</strong>。",
	trustTitle: "啟用前請審查 MCP 信任邊界",
	trustLocal: "本機 stdio 伺服器以<strong>你的完整系統權限</strong>執行。",
	trustRemote: "遠端 SSE 伺服器會收到你的工具輸入。請只使用可信主機。",
	policy: {
		readOnly: "允許唯讀工具",
		readOnlyHint: "伺服器標記為唯讀的工具直接執行；其他工具會詢問，並記住「一律允許」。",
		remember: "詢問後記住",
		rememberHint: "每個工具都會詢問，直到你為它選擇「一律允許」。",
		ask: "每次都詢問",
		askHint: "每次呼叫都會詢問，不記住任何選擇。",
		trusted: "全部允許",
		trustedHint: "工具無需詢問即可執行。",
		untrusted: "不受信任",
		untrustedHint: "每次呼叫都會詢問，結果會被標記，不進行取樣或提問。",
		title: "工具審核",
		alwaysAllowed: "一律允許的工具",
		alwaysAllowedEmpty: "尚無。工具請求審核時選擇「一律允許」。",
	},
	forgetTool: "忘記 {{tool}}",
};
