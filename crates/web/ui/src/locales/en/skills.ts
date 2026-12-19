// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "Refresh",
	emergencyDisable: "Emergency disable",
	howToWriteSkill: "How to write a skill?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "Emergency disable failed: {{error}}",
	disabledCount: "Disabled {{count}} skills",

	// ── Connection ──────────────────────────────────────────
	notConnected: "Not connected to gateway.",

	// ── Install ─────────────────────────────────────────────
	installLabel: "Install from a repository",
	installPlaceholder: "owner/repo or full URL (e.g. anthropics/skills)",
	install: "Install",
	installing: "Installing\u2026",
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
	skillsOf: "Skills in {{source}}",
	noRepos: "No repositories installed",
	repoMenu: "Actions for {{source}}",
	remove: "Remove",
	removing: "Removing…",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "Enabled skills",
	countOf: "({{count}} of {{total}})",
	category: "Category",
	noMatch: "No matching skills",
	noneEnabled: "No skills enabled",
	noneEnabledText: "Turn on a category, or install a repository of skills.",
	deleting: "Deleting...",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} is protected and cannot be deleted here.",
	skillMdSource: "SKILL.md source",

	// ── Metadata ────────────────────────────────────────────
	commit: "Commit",

	// ── Badges ──────────────────────────────────────────────
	enabled: "enabled",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Bundled skill categories",
	bundledDescription: "Toggle categories of built-in skills. Disabled categories are excluded from the agent context.",
	noCategories: "No bundled skills",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "Installed",
	installedReview: "Installed {{source}} ({{count}} skills) — review and enable the skills you need.",
	exported: "Exported {{source}}",
	quarantineCleared: "Cleared quarantine for {{source}}",
	installingSource: "Installing {{source}}…",
	mayTakeWhile: "This may take a while.",
	recipeHint: "{{title}} — ask the agent: “run the {{name}} setup recipe”",
	setupAvailable: "Setup available",
	author: "Author",
	version: "Version",
	homepage: "Website",
	installInProgress: "Another install is in progress, please wait…",
	installSkillFailed: "Failed to install {{name}}: {{error}}",
	installedCount_one: "Installed {{count}} skill",
	installedCount_other: "Installed {{count}} skills",
	installAll: "Install all",
	exporting: "Exporting…",
	export: "Export",
	clearQuarantine: "Clear quarantine",
	quarantined: "Quarantined",
	originalSource: "Original source",
	originalCommit: "Original commit",
	importedFrom: "Imported from",
	view: "View",
	searchSkills: "Search skills…",
	categoriesEnabled: "({{enabled}}/{{total}} enabled)",
	allCount: "All categories ({{count}})",
	skillMdBased: "SKILL.md-based skills.",
	clawhub: {
		securityScan: "Security scan: {{status}}",
		benign: "Benign",
		unknownStatus: "Unknown",
		hasWarnings: "(has warnings)",
		unknown: "unknown",
		viewReport: "view report",
		aiAnalysis: "AI analysis",
		loadFailed: "Failed to load skill info",
		installedToast: "Installed. Review and enable the skill in the Skills tab.",
		installFailed: "Install failed",
		stars_one: "{{value}} star",
		stars_other: "{{value}} stars",
		downloads_one: "{{value}} download",
		downloads_other: "{{value}} downloads",
		installs_one: "{{value}} install",
		installs_other: "{{value}} installs",
		changelog: "Changelog (v{{version}})",
		license: "License: {{license}}",
		searchFailed: "ClawHub search failed",
		tagline: "52k+ community skills from <link>clawhub.ai</link>",
		searchPlaceholder: "Search ClawHub skills (e.g. csv, weather, github)…",
		searching: "Searching…",
		search: "Search",
		searchFailedWith: "ClawHub search failed: {{error}}",
		tryOther: "Try a different search term.",
	},
	extra: {
		deleteConfirm: 'Delete skill "{{name}}"?',
		deleteConfirmText: "This removes the entire skill directory.",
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
		other: {
			label: "Other",
		},
	},
};
