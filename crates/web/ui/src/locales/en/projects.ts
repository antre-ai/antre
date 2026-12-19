// ── Projects page English strings ────────────────────────────

export default {
	description: "A project links sessions to a folder of code.",
	about: "How projects work",
	context:
		"In the sessions of a project, Antre gives the agent the instruction files of the folder (CLAUDE.md, AGENTS.md, .cursorrules and the folders of rules). It first looks for dangerous instructions in them. With one worktree for each session, every session works on its own git branch.",
	empty: "No projects yet",
	emptyHint: "Add a folder above, or let Antre find your git repositories.",
	alreadyAdded: "This folder is already in the list.",
	confirmRemove: "Remove the project “{{name}}”?",
	confirmRemoveText:
		"Its system prompt, its commands and its sandbox settings are lost, and its sessions are no longer linked to it. The folder and its files do not change.",
	confirmRemoveButton: "Remove the project",
	confirmClearAll_one: "Remove the only project from Antre?",
	confirmClearAll_other: "Remove the {{count}} projects from Antre?",
	confirmClearAllText:
		"Their system prompts, their commands and their sandbox settings are lost. Their folders and their files do not change.",
	moreActions: "More actions",
	autoDetect: "Find my projects",
	detecting: "Searching…",
	detected_one: "{{count}} project added",
	detected_other: "{{count}} projects added",
	detectedNone: "No new projects found",
	clearAll: "Remove all the projects",
	autoDetectTooltip: "Looks for git repositories in the usual folders and adds them as projects",
	pathInput: {
		directory: "Folder",
		placeholder: "/path/to/project",
	},
	badges: {
		auto: "Found by Antre",
		worktree: "Worktree",
		setup: "Setup",
		teardown: "Cleanup",
		image: "Image {{image}}",
		indexed: "Indexed",
	},
	card: {
		systemPromptPrefix: "System prompt: ",
		editProject: "Edit the project",
		removeProject: "Remove the project",
	},
	editForm: {
		label: "Name",
		labelPlaceholder: "Name of the project",
		directory: "Folder",
		directoryPlaceholder: "/path/to/project",
		systemPrompt: "System prompt (optional)",
		systemPromptPlaceholder: "More instructions for the agent in this project…",
		setupCommand: "Setup command",
		setupCommandPlaceholder: "e.g. pnpm install",
		teardownCommand: "Cleanup command",
		teardownCommandPlaceholder: "e.g. docker compose down",
		branchPrefix: "Branch prefix",
		branchPrefixPlaceholder: "Default: antre",
		sandboxImage: "Image of the sandbox",
		sandboxImagePlaceholder: "Default (ubuntu:25.10)",
		autoWorktree: "Create a git worktree for each session",
		codeIndex: "Index the code, so that the agent can search it by meaning",
	},
	autoDetectHint:
		"<strong>Find my projects</strong> looks for git repositories in the usual folders of your home folder (<code>~/Projects</code>, <code>~/Developer</code>, <code>~/src</code>, <code>~/code</code>, <code>~/repos</code>, <code>~/workspace</code>, <code>~/dev</code>, <code>~/git</code>) and in the worktrees of Superset (<code>~/.superset/worktrees</code>), and adds them as projects.",
};
