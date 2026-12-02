// ── MCP page English strings ─────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "Refresh",
	introTitle: "MCP (Model Context Protocol)",
	introDescription:
		"tools extend the AI agent with external capabilities \u2014 file access, web fetch, database queries, code search, and more.",
	flowAgent: "Agent",
	flowAntre: "Antre",
	flowLocalProcess: "Local MCP process",
	flowExternalApi: "External API",
	introDetail:
		"Each tool runs as a <strong>local process</strong> on your machine (spawned via npm/uvx). Antre connects to it over stdio and the process makes outbound API calls on your behalf using your tokens. No data is sent to third-party MCP hosts.",

	// ── Security warning ────────────────────────────────────
	securityTitle: "\u26a0\ufe0f MCP servers run as local processes \u2014 review before enabling",
	securityPrivileges:
		"Each MCP server runs with <strong>your full system privileges</strong>. A malicious or compromised server can read your files, exfiltrate credentials, or execute arbitrary commands \u2014 just like any local process.",
	securityReview:
		"<strong>Triple-check the source code</strong> of any MCP server before enabling it. Only install servers from authors you trust, and keep them updated.",
	securityTokens:
		"Each enabled server also adds tool definitions to every chat session's context, consuming tokens. Only enable servers you actively need.",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "Popular MCP servers",
	browseAll: "Browse all servers on GitHub \u2192",
	configRequired: "config required",
	adding: "Adding\u2026",
	confirm: "Confirm",

	// ── Featured server descriptions ────────────────────────
	featured: {
		filesystemDesc: "Secure file operations with configurable access controls",
		filesystemHint: "Last arg is the allowed directory path",
		memoryDesc: "Knowledge graph-based persistent memory system",
		githubDesc: "GitHub API integration \u2014 repos, issues, PRs, code search",
		githubHint: "Requires a GitHub personal access token",
		linearDesc: "Remote Linear MCP server with browser OAuth",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "Arguments",
	envVarsLabel: "Environment variables (KEY=VALUE per line)",

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "Add custom MCP server",
	stdioLocal: "Stdio (local)",
	sseRemote: "SSE (remote)",
	commandLabel: "Command",
	commandPlaceholder: "npx -y mcp-remote https://mcp.example.com/mcp",
	serverUrlLabel: "Server URL",
	serverUrlPlaceholder: "https://mcp.example.com/mcp",
	nameLabel: "Name:",
	editableAfterAdding: "(editable after adding)",
	hideEnvVars: "Hide env vars",
	showEnvVars: "+ Environment variables",
	envVarsPlaceholder: "API_KEY=sk-...",

	// ── Server card ─────────────────────────────────────────
	edit: "Edit",
	restart: "Restart",
	toolCount: "{{count}} tool",
	toolCountPlural: "{{count}} tools",
	tokenEstimate: "~{{tokens}} tokens",
	loadingTools: "Loading tools\u2026",
	noTools: "No tools exposed by this server.",

	// ── Configured servers section ──────────────────────────
	configuredTitle: "Configured MCP servers",
	noServersConfigured: "No MCP tools configured. Add one from the popular list above or enter a custom command.",
	loadingServers: "Loading MCP servers\u2026",

	// ── Toast messages ──────────────────────────────────────
	addedServer: 'Added MCP tool "{{name}}"',
	failedToAdd: 'Failed to add "{{name}}": {{error}}',
	failedGeneric: "Failed: {{error}}",
	restarted: 'Restarted "{{name}}"',
	updated: 'Updated "{{name}}"',
	failedToUpdate: "Failed to update: {{error}}",
	removed: 'Removed "{{name}}"',
	removeConfirm: 'This will stop and remove the "{{name}}" MCP tool. This action cannot be undone.',
	timeoutPositive: "Timeout must be a positive number",
	requestTimeoutPositive: "MCP request timeout must be a positive number",
	settingsSaved: "Saved MCP settings. Restart servers to apply.",
	oauthHint: "After adding, click Enable and complete OAuth",
	urlRequired: "URL required",
	headersLabel: "Headers (KEY=VALUE per line)",
	envLabel: "Env vars (KEY=VALUE per line)",
	streamableHttp: "Streamable HTTP",
	sseUrlHint:
		"If the server requires OAuth, your browser opens for sign-in when you enable or restart it. URL query values may use <code>$NAME</code> or <code>${NAME}</code> placeholders from Settings → Environment variables.",
	requestHeaders: "Request headers (optional, KEY=VALUE per line)",
	headersHint:
		"Optional request headers are sent to the remote MCP host. Stored header values stay hidden after save, and values may use <code>$NAME</code> or <code>${NAME}</code> placeholders.",
	timeoutOverrideOptional: "Timeout override (seconds, optional)",
	useGlobalDefault: "Use global default",
	oauthRequiredFor: 'OAuth required for "{{name}}"',
	serverDisabled: 'Disabled "{{name}}"',
	serverEnabled: 'Enabled "{{name}}"',
	oauthStarted: 'OAuth started for "{{name}}"',
	reauthFailed: "Re-auth failed: {{error}}",
	commandRequired: "Command required",
	toolCountLabel_one: "{{count}} tool",
	toolCountLabel_other: "{{count}} tools",
	authFailed: "Auth failed",
	oauthRequired: "OAuth required",
	reauth: "Re-auth",
	transport: "Transport",
	currentUrl: "Current URL",
	urlHidden: "(stored URL hidden until the API returns sanitized text)",
	replaceUrl: "Replace URL (leave blank to keep the current URL)",
	replaceUrlHint:
		"Leave this blank to preserve the stored URL. Query values may use <code>$NAME</code> or <code>${NAME}</code> placeholders. OAuth, if required, runs in your browser when the server is enabled.",
	currentHeaders: "Current headers",
	keepHeaders: "Keep stored headers",
	clearHeaders: "Clear stored headers",
	replaceHeaders: "Replace headers (optional, KEY=VALUE per line)",
	clearHeadersWarning: "Saving now removes every stored header for this remote server.",
	replaceHeadersHint:
		"Leave blank to preserve stored headers. Enter new lines to replace them, or click <strong>Clear stored headers</strong> to remove them entirely. Use <code>$NAME</code> or <code>${NAME}</code> for env-backed values.",
	currentEnv: "Current env vars",
	keepEnv: "Keep stored env vars",
	clearEnv: "Clear stored env vars",
	replaceEnv: "Replace env values (KEY=VALUE per line)",
	clearEnvWarning: "Saving now removes every stored env var for this stdio server.",
	envHint:
		"Stored values are hidden. Leave values blank to preserve existing env vars; enter values only for keys you want to replace.",
	timeoutOverride: "Timeout override (seconds)",
	hidden: "(hidden)",
	headersShort: "HEADERS",
	readOnly: "read-only",
	noServers: "No MCP tools configured.",
	requestTimeout: "Request timeout",
	requestTimeoutHint: "Controls how long Antre waits for an MCP server response.",
	timeoutSeconds: "Timeout (seconds)",
	introShort: "tools extend the AI agent with external capabilities.",
	flowLocalRemote: "Local / remote MCP",
	supportsBoth:
		"Supports both <strong>local stdio MCP processes</strong> and <strong>remote Streamable HTTP/SSE servers</strong>.",
	trustTitle: "Review MCP trust boundaries before enabling",
	trustLocal: "Local stdio servers run with <strong>your full system privileges</strong>.",
	trustRemote: "Remote SSE servers receive your tool inputs. Use trusted hosts only.",
	policy: {
		readOnly: "Allow read-only tools",
		readOnlyHint: "Tools the server marks read-only run; others ask, and “always allow” is remembered.",
		remember: "Ask, then remember",
		rememberHint: "Every tool asks until you choose “always allow” for it.",
		ask: "Ask every time",
		askHint: "Every call asks. Nothing is remembered.",
		trusted: "Allow everything",
		trustedHint: "Tools run without asking.",
		untrusted: "Untrusted",
		untrustedHint: "Every call asks, results are flagged, no sampling or questions.",
		title: "Tool approval",
		alwaysAllowed: "Always allowed tools",
		alwaysAllowedEmpty: "None yet. Choose “Always allow” when a tool asks for approval.",
	},
	forgetTool: "Forget {{tool}}",
};
