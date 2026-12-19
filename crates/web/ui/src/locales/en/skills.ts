// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "Refresh",
	emergencyDisable: "Emergency disable",
	howToWriteSkill: "How to write a skill?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "Emergency disable failed: {{error}}",
	disabledCount_one: "{{count}} skill disabled",
	disabledCount_other: "{{count}} skills disabled",

	// ── Install ─────────────────────────────────────────────
	installLabel: "Install from a repository",
	installPlaceholder: "owner/repo or full URL (e.g. anthropics/skills)",
	install: "Install",
	installing: "Installing\u2026",
	installFailed: "{{name}} was not installed: {{error}}",
	failedGeneric: "Failed: {{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "Loading skills\u2026",
	loadFailed: "The skills could not be loaded",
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
	noSkillsInRepo: "No skills in this repository",
	repoUnreadable: "The skills of this repository could not be read",
	orphaned:
		"This folder is not in the list of installed repositories, so its skills are not used. Remove it, or install the repository again.",
	actionsFor: "Actions for {{name}}",
	remove: "Remove",
	removing: "Removing…",
	removeFailed: "{{name}} was not removed: {{error}}",

	// ── Skills of this machine ────────────────────────────────
	availableTitle: "Available skills",
	countOf: "{{count}} of {{total}}",
	enabledOf_one: "{{count}} of {{total}} enabled",
	enabledOf_other: "{{count}} of {{total}} enabled",
	category: "Category",
	noMatch: "No matching skills",
	showAll: "Show all skills",
	noneYet: "No skills yet",
	noneYetText: "Install a repository of skills, or find one on ClawHub.",
	source: {
		personal: "Personal",
		project: "Project",
		plugin: "Plugin",
		registry: "Repository",
		bundled: "Built-in",
	},
	deleting: "Deleting...",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} is protected and cannot be deleted here.",
	skillMdSource: "SKILL.md source",

	// ── Metadata ────────────────────────────────────────────
	commit: "Commit",

	// ── Badges ──────────────────────────────────────────────
	on: "Enabled",
	off: "Off",
	protected: "Protected",
	trusted: "Trusted",
	trustedOf: "{{count}} of {{total}} trusted",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Categories of built-in skills",
	bundledDescription: "Agents do not see the skills of a category that is off.",
	noCategories: "No built-in skills",
	categoriesFailed: "The categories could not be loaded",
	categoryFailed: "{{name}} was not changed: {{error}}",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "Installed",
	installedReview_one: "{{source}} installed, with {{count}} skill. Review it, then enable it if you need it.",
	installedReview_other: "{{source}} installed, with {{count}} skills. Review them, then enable the ones you need.",
	exported: "{{source}} exported",
	exportFailed: "{{name}} was not exported: {{error}}",
	bundlePath: "Path of the bundle",
	quarantineCleared: "{{source}} is out of quarantine",
	quarantineKept: "{{name}} is still in quarantine: {{error}}",
	installingSource: "Installing {{source}}…",
	mayTakeWhile: "This may take a while.",
	recipeHint: "{{title}} — ask the agent: “run the {{name}} setup recipe”",
	setupAvailable: "Setup available",
	author: "Author",
	version: "Version",
	homepage: "Website",
	enableSkillFailed: "{{name}} was not enabled: {{error}}",
	disableSkillFailed: "{{name}} was not disabled: {{error}}",
	deleteSkillFailed: "{{name}} was not deleted: {{error}}",
	enabledCount_one: "{{count}} skill enabled",
	enabledCount_other: "{{count}} skills enabled",
	enableAll: "Enable all",
	exporting: "Exporting…",
	export: "Export",
	clearQuarantine: "Clear quarantine",
	quarantined: "Quarantined",
	quarantinedCannotEnable: "Clear the quarantine first.",
	originalSource: "Original source",
	originalCommit: "Original commit",
	importedFrom: "Imported from",
	view: "View",
	searchSkills: "Search skills…",
	allCount: "All categories ({{count}})",
	skillMdBased: "SKILL.md-based skills.",
	clawhub: {
		securityScan: "Security scan: {{status}}",
		verdict: {
			benign: "No threat found",
			clean: "No threat found",
			suspicious: "Suspicious",
			malicious: "Malicious",
			pending: "In progress",
			unknown: "Unknown",
		},
		hasWarnings: "(has warnings)",
		viewReport: "View the report",
		aiAnalysis: "AI analysis",
		loadFailed: "This skill could not be loaded from ClawHub",
		installed: "Installed",
		installFailed: "{{name}} was not installed: {{error}}",
		installedNews: "{{name}} is installed. It stays off until you enable it.",
		installedText: "It stays off until you enable it in Settings › Skills.",
		openPage: "View on ClawHub",
		usage: "Usage",
		stars_one: "{{value}} star",
		stars_other: "{{value}} stars",
		downloads_one: "{{value}} download",
		downloads_other: "{{value}} downloads",
		installs_one: "{{value}} install",
		installs_other: "{{value}} installs",
		changelog: "Changelog (v{{version}})",
		license: "License",
		searchFailed: "The search on ClawHub failed",
		tagline: "52k+ community skills from <link>clawhub.ai</link>",
		searchPlaceholder: "Search ClawHub skills (e.g. csv, weather, github)…",
		searching: "Searching…",
		search: "Search",
		tryOther: "Try a different search term.",
	},
	extra: {
		deleteConfirm: "Delete the skill “{{name}}”?",
		deleteConfirmText: "Its whole folder is deleted: SKILL.md and the files beside it.",
		disableAllConfirm: "Disable all third-party skills now?",
		disableAllText:
			"Skills from repositories and from ClawHub stop at once. Built-in skills and your own stay as they are.",
		disableAll: "Disable all",
		enableAllConfirm_one: "Enable {{count}} skill of {{source}}?",
		enableAllConfirm_other: "Enable {{count}} skills of {{source}}?",
		enableAllText: "Agents will follow their instructions: enable only what you trust.",
		clearQuarantineConfirm: "Clear quarantine for {{source}}?",
		clearQuarantineText:
			"Its skills can then be enabled. Review them first: they come from an imported bundle or have changed since you trusted them.",
		removeRepoConfirm: "Remove {{source}}?",
		removeRepoText_one: "Its skill is deleted and agents can no longer use it.",
		removeRepoText_other: "Its {{count}} skills are deleted and agents can no longer use them.",
		removeFolderText: "Its folder is deleted.",
		removeRepo: "Remove the repository",
		searchIn: "Search skills in {{source}}…",
		deleted: "{{name}} deleted",
		disabled: "{{name}} disabled",
		enabled: "{{name}} enabled",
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
