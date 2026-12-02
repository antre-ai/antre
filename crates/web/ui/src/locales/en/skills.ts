// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "Refresh",
	emergencyDisable: "Emergency disable",
	description:
		"SKILL.md-based skills discovered from project, personal, and installed paths. Imported bundles stay quarantined until explicitly cleared.",
	howToWriteSkill: "How to write a skill?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableConfirm: "Disable all third-party skills now?",
	disableAll: "Disable all",
	emergencyDisableFailed: "Emergency disable failed: {{error}}",
	disabledCount: "Disabled {{count}} skills",

	// ── Connection ──────────────────────────────────────────
	notConnected: "Not connected to gateway.",

	// ── Install ─────────────────────────────────────────────
	installPlaceholder: "owner/repo or full URL (e.g. anthropics/skills)",
	install: "Install",
	installing: "Installing\u2026",
	installingSource: "Installing {{source}}...",
	installMayTakeWhile: "This may take a while (download + scan).",
	installedSuccess: "Installed {{source}} ({{count}} skill{{s}})",
	failedGeneric: "Failed: {{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "Loading skills\u2026",
	invalid: {
		title_one: "{{count}} skill could not be loaded",
		title_other: "{{count}} skills could not be loaded",
		hint: "Fix the SKILL.md frontmatter below; the skill loads again on the next refresh.",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "Featured repositories",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "Installed repositories",
	noRepos: "No repositories installed.",
	enabledCount: "{{enabled}}/{{total}} enabled",
	sha: "sha {{sha}}",
	sourceChanged: "source changed",
	orphanedOnDisk: "orphaned on disk",
	remove: "Remove",
	removing: "Removing...",
	searchSkillsIn: "Search skills in {{source}}\u2026",
	orphanedRepoHint: "Orphaned repo: reinstall to restore metadata",
	noMatchingSkills: "No matching skills.",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "Enabled skills",
	colName: "Name",
	colDescription: "Description",
	colSource: "Source",
	deletedSkill: "Deleted {{name}}",
	disabledSkill: "Disabled {{name}}",
	cannotDisableUnknownSource: "Cannot disable: unknown source for skill.",
	deleteSkillConfirm: 'Delete skill "{{name}}"? This removes the entire skill directory.',
	disabling: "Disabling...",
	deleting: "Deleting...",

	// ── Skill detail panel ──────────────────────────────────
	protected: "Protected",
	protectedCannotDelete: "Skill {{name}} is protected and cannot be deleted from UI",
	trustAndEnable: "Trust & enable",
	trustSkillConfirm: 'Trust skill "{{name}}" from {{source}}?',
	trustFailed: "Trust failed: {{error}}",
	failedToLoad: "Failed to load: {{error}}",
	skillMdSource: "SKILL.md source",

	// ── Metadata ────────────────────────────────────────────
	author: "Author: {{name}}",
	commit: "Commit:",
	commitAge: "Commit age: {{days}} day{{s}}",
	viewSource: "View source",
	allowedTools: "Allowed tools: {{tools}}",

	// ── Badges ──────────────────────────────────────────────
	blocked: "blocked",
	eligible: "eligible",
	noDeps: "no deps declared",
	untrusted: "untrusted",
	enabled: "enabled",

	// ── Missing deps ────────────────────────────────────────
	missing: "Missing: {{deps}}",
	installVia: "Install via {{kind}}",
	installDepConfirm:
		"Install dependency for {{name}}?\n\n{{preview}}\n\nOnly continue if you trust this skill and its source.",
	installedDep: "Installed dependency for {{name}}",
	installFailed: "Install failed: {{error}}",

	// ── Commit warning ──────────────────────────────────────
	recentCommitWarning: "Recent commit warning:",
	recentCommitMessage:
		"This skill was updated {{days}} day{{s}} ago. Treat recent updates as high risk and review diffs before trusting/enabling.",

	// ── Drift warning ───────────────────────────────────────
	driftWarning: "Source changed since last trust; review updates before enabling again.",

	// ── Security warning ────────────────────────────────────
	securityTitle: "\u26a0\ufe0f Skills run code on your machine \u2014 treat every skill as untrusted",
	securityIntro:
		"Skills are community-authored instructions that the AI agent follows <strong>with your full system privileges</strong>. Popularity or download count does not mean a skill is safe. A malicious skill can instruct the agent to:",
	threat1: "Execute arbitrary shell commands on your machine (install malware, cryptominers, backdoors)",
	threat2:
		"Read and exfiltrate sensitive data \u2014 SSH keys, API tokens, browser cookies, credentials, env variables",
	threat3: "Modify or delete files across your filesystem, including other projects",
	threat4: "Send your data to remote servers via curl/wget without your knowledge",
	securityReview:
		"Triple-check the source code of every skill before enabling it. Read the full SKILL.md and any scripts it references \u2014 these are the exact instructions the agent will execute on your behalf. Do not trust a skill just because it is popular, highly downloaded, or appears on a leaderboard.",
	securitySandbox:
		"With sandbox mode enabled (Docker, Apple Container, or cgroup), command execution is isolated and the damage a malicious skill can do is significantly limited.",
	dismiss: "Dismiss",
	disableAllThirdParty: "Disable all third-party skills",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Bundled Skill Categories",
	bundledDescription: "Toggle categories of built-in skills. Disabled categories are excluded from the agent context.",

	// ── Featured skill descriptions ─────────────────────────
	featuredOpenClaw: "Community skills from ClawdHub",
	featuredAnthropic: "Official Anthropic agent skills",
	featuredVercelAgent: "Vercel agent skills collection",
	featuredVercelSkills: "Vercel skills toolkit",
	installedBadge: "Installed",
	installedReview: "Installed {{source}} ({{count}} skills) — review and enable the skills you need.",
	exported: "Exported {{source}}",
	quarantineCleared: "Cleared quarantine for {{source}}",
	installingLabel: "Installing",
	mayTakeWhile: "This may take a while.",
	recipeHint: "{{title}} — ask the agent: “run the {{name}} setup recipe”",
	setupAvailable: "Setup available",
	authorLabel: "Author:",
	installInProgress: "Another install is in progress, please wait…",
	installSkillFailed: "Failed to install {{name}}: {{error}}",
	installedCount_one: "Installed {{count}} skill",
	installedCount_other: "Installed {{count}} skills",
	installAll: "Install all",
	exporting: "Exporting…",
	export: "Export",
	clearQuarantine: "Clear quarantine",
	quarantined: "Quarantined",
	originalSource: "Original source:",
	originalCommit: "Original commit:",
	importedFrom: "Imported from:",
	view: "View",
	searchSkills: "Search skills…",
	categoriesEnabled: "({{enabled}}/{{total}} enabled)",
	allCount: "All ({{count}})",
	skillMdBased: "SKILL.md-based skills.",
	clawhub: {
		ago: {
			m: "{{count}}m ago",
			h: "{{count}}h ago",
			d: "{{count}}d ago",
			mo: "{{count}}mo ago",
			y: "{{count}}y ago",
		},
		securityScan: "Security scan: {{status}}",
		benign: "Benign",
		unknownStatus: "Unknown",
		hasWarnings: "(has warnings)",
		unknown: "unknown",
		viewReport: "view report",
		aiAnalysis: "AI analysis:",
		loadFailed: "Failed to load skill info",
		installedToast: "Installed. Review and enable the skill in the Skills tab.",
		installFailed: "Install failed",
		downloads_one: "{{value}} download",
		downloads_other: "{{value}} downloads",
		installs_one: "{{count}} install",
		installs_other: "{{count}} installs",
		changelog: "Changelog (v{{version}})",
		license: "License: {{license}}",
		installed: "Installed",
		installing: "Installing…",
		install: "Install",
		close: "Close",
		view: "View",
		searchFailed: "ClawHub search failed",
		tagline: "52k+ community skills from <link>clawhub.ai</link>",
		searchPlaceholder: "Search ClawHub skills (e.g. csv, weather, github)…",
		searching: "Searching…",
		search: "Search",
		searchFailedWith: "ClawHub search failed: {{error}}",
		noResults: "No skills found. Try a different search term.",
	},
	extra: {
		disableAllConfirm: "Disable all third-party skills now?",
		disableAll: "Disable all",
		enableAllConfirm_one: "You are about to enable {{count}} skill. Continue?",
		enableAllConfirm_other: "You are about to enable {{count}} skills. Continue?",
		clearQuarantineConfirm: "Clear quarantine for {{source}}?",
		searchIn: "Search skills in {{source}}…",
		deleted: "Deleted {{name}}",
		disabled: "Disabled {{name}}",
	},
	repos: {
		anthropic: "Official Anthropic agent skills",
		vercelAgent: "Vercel agent skills collection",
		vercel: "Vercel skills toolkit",
		gbrain: "Knowledge graph with hybrid search for agent memory",
	},
	categories: {
		apple: {
			label: "Apple",
			description: "Apple ecosystem (Shortcuts, HomeKit)",
		},
		audio: {
			label: "Audio",
			description: "Audio processing and music",
		},
		autonomousAiAgents: {
			label: "Autonomous AI agents",
			description: "Multi-agent orchestration",
		},
		creative: {
			label: "Creative",
			description: "Writing, art and content creation",
		},
		dataScience: {
			label: "Data science",
			description: "Data analysis and visualization",
		},
		devops: {
			label: "DevOps",
			description: "Infrastructure, CI/CD and deployment",
		},
		dogfood: {
			label: "Dogfood",
			description: "Internal tooling and self-reference",
		},
		email: {
			label: "Email",
			description: "Email management and automation",
		},
		gaming: {
			label: "Gaming",
			description: "Game development and gaming tools",
		},
		github: {
			label: "GitHub",
			description: "GitHub workflows and integrations",
		},
		media: {
			label: "Media",
			description: "Image, video and media processing",
		},
		messaging: {
			label: "Messaging",
			description: "Chat platforms and messaging",
		},
		mlops: {
			label: "MLOps",
			description: "ML training, fine-tuning and deployment",
		},
		noteTaking: {
			label: "Note taking",
			description: "Notes and knowledge management",
		},
		productivity: {
			label: "Productivity",
			description: "Task management and workflows",
		},
		research: {
			label: "Research",
			description: "Academic papers and web research",
		},
		smartHome: {
			label: "Smart home",
			description: "Home automation and IoT",
		},
		socialMedia: {
			label: "Social media",
			description: "Social platform integrations",
		},
		softwareDevelopment: {
			label: "Software development",
			description: "Coding, testing and dev tools",
		},
	},
};
