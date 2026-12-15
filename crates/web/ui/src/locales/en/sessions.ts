// ── Sessions English strings ─────────────────────────────────

export default {
	// Welcome card
	welcome: {
		greeting: "Hello!",
		greetingWithName: "Hello, {{name}}!",
		noProviders: {
			title: "No LLM providers configured",
			description: "Configure at least one provider to start chatting.",
		},
	},

	// Session list tabs
	views: {
		cron: "Cron runs",
		cronUnread_one: "Cron runs, {{count}} unread",
		cronUnread_other: "Cron runs, {{count}} unread",
		cronTitle: "Cron runs",
		archivedCount_one: "{{count}} archived session",
		archivedCount_other: "{{count}} archived sessions",
		archivedTitle: "Archived",
		back: "Back to sessions",
		searchArchived: "Search archived sessions",
		noCron: "No cron runs.",
		noArchived: "No archived sessions.",
		noArchivedMatch: "No archived session matches.",
	},

	// Session list
	list: {
		newSession: "New session",
		clearAll: "Clear",
		clearAllConfirm: "Delete {{count}} session? Main, Telegram and cron sessions will be kept.",
		clearAllConfirmPlural: "Delete {{count}} sessions? Main, Telegram and cron sessions will be kept.",
		clearing: "Clearing\u2026",
		waitingApproval: "Waiting for approval",
		sessionName: "Session name",
		collapse: "Collapse sub-sessions",
		expand: "Expand sub-sessions",
		subSessions_one: "{{count}} sub-session",
		subSessions_other: "{{count}} sub-sessions",
		channelActive: "Active {{channel}} session",
		channelInactive: "{{channel}} session (inactive)",
		bulkDeleteConfirm_one: "Delete {{count}} session? Main, channel-bound and cron sessions are kept.",
		bulkDeleteConfirm_other: "Delete {{count}} sessions? Main, channel-bound and cron sessions are kept.",
	},

	// Session header
	header: {
		fork: "Fork",
		forkTooltip: "Fork session",
		share: "Share",
		shareTooltip: "Share snapshot",
		clear: "Clear",
		clearTooltip: "Clear session",
		clearing: "Clearing\u2026",
		delete: "Delete",
		deleteTooltip: "Delete session",
		deleteConfirm: "Delete this session?",
		deleteWorktreeConfirm: "Worktree has uncommitted changes. Force delete?",
		renameTooltip: "Click to rename",
		renameSessionTooltip: "Rename session",
		generateTitleTooltip: "Auto-generate title from conversation",
		generateTitleFailed: "Failed to auto-generate title",
		autoTitle: "Auto-title",
		deleteFailed: "Failed to delete session",
		stopFailed: "Failed to stop response",
		stopTooltip: "Stop generation",
		stopping: "Stopping\u2026",
		archive: "Archive",
		archiveTooltip: "Archive session",
		unarchive: "Unarchive",
		unarchiveTooltip: "Unarchive session",
		archiveFailed: "Failed to update archive state",
		markdownSaved: "Session saved as Markdown",
		markdownSaveFailed: "Failed to save session as Markdown",
		saveMarkdownTooltip: "Save as Markdown",
		saveMarkdownLabel: "Save .md",
		releaseChannel: "Release channel",
		releasing: "Releasing\u2026",
		releaseFailed: "Failed to release channel",
		attachedToNamedChannel: "Attached to {{channel}}. Runs without tools or private context until released.",
		attachedToChannel: "Attached to a channel. Runs without tools or private context until released.",
		releasedFromNamedChannel: "Released from {{channel}}. Tools and private context are available here again.",
		releasedFromChannel: "Released from its channel. Tools and private context are available here again.",
		agentSwitchFailed: "Failed to switch agent",
		nodeSwitchFailed: "Failed to switch node",
		defaultAgentSuffix: " (default)",
		switching: "Switching\u2026",
		local: "Local",
		sshTarget: "SSH: {{target}}",
		sessionAgent: "Session agent",
		sessionNode: "Session node",
	},

	// Session item (list)
	item: {
		activeTelegram: "Active Telegram session",
		inactiveTelegram: "Telegram session (inactive)",
		fork: "fork@{{point}}",
	},

	// Session metadata (footer)
	meta: {
		tokenUsage: "{{inTokens}} in / {{outTokens}} out",
		modelProvider: "{{provider}} / {{model}}",
	},

	// Session actions
	actions: {
		clearFailed: "Clear failed",
	},

	// Share
	share: {
		linkCopied: "Share link copied",
		privateNotice: "Private link includes a key, share it only with trusted people",
		createFailed: "Failed to create share link",
	},

	// Search
	search: {
		noResults: "No results",
		placeholder: "Search sessions\u2026",
	},

	// Projects
	projects: {
		allSessions: "All sessions",
		noMatching: "No matching projects",
		filterTooltip: "Filter sessions by project",
	},
	// ── Context menus ────────────────────────────────────────
	menu: {
		renameFailed: "Rename failed",
		moveFailed: "Move failed",
		movedTo: "Moved to {{project}}",
		removedFromProject: "Removed from its project",
		forkFailed: "Fork failed",
		shareFailed: "Failed to create share link",
		shareCopied: "Share link copied",
		archiveFailed: "Archive failed",
		unarchiveFailed: "Unarchive failed",
		mainNotDeletable: "The main session cannot be deleted",
		deleted: "Deleted “{{name}}”",
		undo: "Undo",
		deleteFailed: "Failed to delete session",
		untitled: "Session",
		rename: "Rename",
		pin: "Pin",
		unpin: "Unpin",
		moveToProject: "Move to project…",
		openInPane: "Open beside this chat",
		moveToProjectTitle: "Move to project",
		nestUnder: "Nest under…",
		nestUnderTitle: "Nest under",
		moveToTopLevel: "Move to top level",
		nestNoCandidates: "No other session to nest under",
		nestFailed: "Could not change the parent session",
		noProject: "No project",
		share: "Share…",
	},
	groups: {
		pinned: "Pinned",
		sessions: "Sessions",
		ungrouped: "No group",
		new: "New group",
		moveTo: "Move to group…",
		moveTitle: "Move to group",
		nameLabel: "Group name",
		namePlaceholder: "Group name",
		rename: "Rename group",
		moveUp: "Move up",
		moveDown: "Move down",
		delete: "Delete group",
		actionsFor: "Actions for {{name}}",
		failed: "Could not update the session list",
		apiKey: "API key: {{name}}",
		apiKeyFallback: "API key #{{id}}",
	},
	filters: {
		status: "Filter by status",
		all: "All",
		running: "Running",
		unread: "Unread",
		branch: "Filter by branch",
		allBranches: "All branches",
	},
	dates: {
		today: "Today",
		yesterday: "Yesterday",
		week: "This week",
		older: "Older",
	},
	tree: {
		noProject: "No project",
		newChatHere: "New chat in this project",
	},
};
