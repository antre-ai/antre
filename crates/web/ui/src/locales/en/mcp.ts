// ── MCP page English strings ─────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "Refresh",
	introTitle: "MCP (Model Context Protocol)",
	flowAgent: "Agent",
	flowAntre: "Antre",
	flowExternalApi: "External API",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "Popular MCP servers",
	browseAll: "Browse all servers on GitHub \u2192",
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

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "Add custom MCP server",
	stdioLocal: "Stdio (local)",
	sseRemote: "SSE (remote)",
	commandLabel: "Command",
	serverUrlLabel: "Server URL",
	hideEnvVars: "Hide env vars",
	showEnvVars: "+ Environment variables",

	// ── Server card ─────────────────────────────────────────
	edit: "Edit",
	restart: "Restart",
	loadingTools: "Loading tools\u2026",
	noTools: "No tools exposed by this server.",

	// ── Configured servers section ──────────────────────────
	configuredTitle: "Configured MCP servers",
	loadingServers: "Loading MCP servers\u2026",

	// ── Toast messages ──────────────────────────────────────
	addedServer: 'Added MCP tool "{{name}}"',
	failedToAdd: 'Failed to add "{{name}}": {{error}}',
	failedGeneric: "Failed: {{error}}",
	restarted: 'Restarted "{{name}}"',
	notStarted: "“{{name}}” did not start",
	didNotStart: "Did not start",
	didNotStartTitle: "The server is on but did not start",
	updated: 'Updated "{{name}}"',
	removed: 'Removed "{{name}}"',
	removeConfirm: 'Remove "{{name}}"?',
	removeConfirmText: 'This will stop and remove the "{{name}}" MCP tool. This action cannot be undone.',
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
