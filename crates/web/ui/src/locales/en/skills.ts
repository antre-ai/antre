// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Skills",
	refresh: "Refresh",
	emergencyDisable: "Disable third-party skills",
	howToWriteSkill: "How to write a skill",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "Could not disable the third-party skills: {{error}}",
	disabledCount_one: "{{count}} skill disabled",
	disabledCount_other: "{{count}} skills disabled",

	// ── Install ─────────────────────────────────────────────
	installLabel: "Install from a repository",
	installHint: "owner/repo, or the full URL of the repository.",
	install: "Install",
	installFailed: "Could not install {{name}}: {{error}}",
	openFailed: "Could not open the skill: {{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "Loading the skills…",
	loadFailed: "Could not load the skills",
	invalid: {
		title_one: "Could not load {{count}} skill",
		title_other: "Could not load {{count}} skills",
		hint: "Fix the header of each SKILL.md file below, then refresh.",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "Featured repositories",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "Installed repositories",
	skillsOf: "Skills in {{source}}",
	noRepos: "No repositories yet",
	noSkillsInRepo: "No skills in this repository",
	repoUnreadable: "Could not read the skills of this repository",
	orphaned:
		"This folder is not in the list of installed repositories, so its skills are not used. Remove it, or install the repository again.",
	actionsFor: "Actions for {{name}}",
	remove: "Remove",
	removing: "Removing…",
	removeFailed: "Could not remove {{name}}: {{error}}",

	// ── Skills of this machine ────────────────────────────────
	availableTitle: "Available skills",
	countOf: "{{count}} of {{total}}",
	enabledOf_one: "{{count}} of {{total}} enabled",
	enabledOf_other: "{{count}} of {{total}} enabled",
	category: "Category",
	noMatch: "No skills match",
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
	deleting: "Deleting…",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} is protected and cannot be deleted here.",
	skillMdSource: "SKILL.md source",

	// ── Metadata ────────────────────────────────────────────
	commit: "Commit",

	// ── Badges ──────────────────────────────────────────────
	on: "Enabled",
	off: "Disabled",
	protected: "Protected",
	trusted: "Trusted",
	trustedOf: "{{count}} of {{total}} trusted",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Categories of built-in skills",
	bundledDescription: "Agents do not see the skills of a disabled category.",
	noCategories: "No built-in skills",
	categoriesFailed: "Could not load the categories",
	categoryFailed: "Could not change {{name}}: {{error}}",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "Installed",
	installedReview_one:
		"{{source}} installed, with {{count}} skill. Review it in Settings › Skills, then enable it if you need it.",
	installedReview_other:
		"{{source}} installed, with {{count}} skills. Review them in Settings › Skills, then enable the ones you need.",
	exported: "{{source}} exported",
	exportFailed: "Could not export {{name}}: {{error}}",
	bundlePath: "Path of the archive",
	quarantineCleared: "{{source}} is out of quarantine",
	quarantineKept: "Could not clear the quarantine of {{name}}: {{error}}",
	installingSource: "Installing {{source}}…",
	mayTakeWhile: "This may take a while.",
	recipeHint: "{{title}} — ask the agent: “run the {{name}} setup recipe”",
	setupAvailable: "Setup available",
	author: "Author",
	version: "Version",
	homepage: "Website",
	enableSkillFailed: "Could not enable {{name}}: {{error}}",
	disableSkillFailed: "Could not disable {{name}}: {{error}}",
	deleteSkillFailed: "Could not delete {{name}}: {{error}}",
	enabledCount_one: "{{count}} skill enabled",
	enabledCount_other: "{{count}} skills enabled",
	enableAll: "Enable all",
	exporting: "Exporting…",
	export: "Export",
	clearQuarantine: "Clear the quarantine",
	quarantined: "Quarantined",
	quarantinedCannotEnable: "Clear the quarantine first.",
	originalSource: "Original source",
	originalCommit: "Original commit",
	importedFrom: "Imported from",
	view: "View",
	searchSkills: "Search skills…",
	allCount: "All categories ({{count}})",
	skillMdBased: "A skill teaches the agents how to do a task, in a SKILL.md file.",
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
		hasWarnings: "{{verdict}} (has warnings)",
		viewReport: "View the report",
		aiAnalysis: "AI analysis",
		loadFailed: "Could not load this skill from ClawHub",
		installed: "Installed",
		installedNews: "{{name}} is installed. It stays disabled until you enable it.",
		installedText: "It stays disabled until you enable it in the Skills tab.",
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
		tagline: "Over 52,000 community skills from <link>clawhub.ai</link>",
		searchPlaceholder: "Search ClawHub skills (e.g. csv, weather, github)…",
		searching: "Searching…",
		search: "Search",
		tryOther: "Try a different search term.",
	},
	extra: {
		deleteConfirm: "Delete the skill “{{name}}”?",
		deleteConfirmText: "Its whole folder is deleted: SKILL.md and the files beside it. This cannot be undone.",
		deleteSkill: "Delete the skill",
		disableAllConfirm: "Disable all third-party skills?",
		disableAllText:
			"Skills from repositories and from ClawHub stop at once. Built-in skills and your own stay as they are.",
		disableAll: "Disable all",
		enableAllConfirm_one: "Enable {{count}} skill of {{source}}?",
		enableAllConfirm_other: "Enable {{count}} skills of {{source}}?",
		enableAllText: "Agents will follow their instructions: enable only what you trust.",
		clearQuarantineConfirm: "Clear the quarantine of {{source}}?",
		clearQuarantineText:
			"Its skills can then be enabled. Review them first: they come from an imported archive or have changed since you trusted them.",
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
		anthropic: "Official skills by Anthropic",
		vercelAgent: "Collection of skills by Vercel",
		vercel: "Skills toolkit by Vercel",
		gbrain: "Knowledge graph with hybrid search for the memory of agents",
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
